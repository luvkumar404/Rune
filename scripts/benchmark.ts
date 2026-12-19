import { Command } from "commander";
import { execFile } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { defaultModels } from "../src/config/models.js";
import { parseModel } from "../src/providers/registry.js";

const exec = promisify(execFile);
const tasks = [
  {
    name: "sum",
    broken: "a => a.reduce((s, n) => s - n, 0)",
    fixed: "a => a.reduce((s, n) => s + n, 0)",
    assertions:
      "assert.equal(fn([1,2,3]),6); assert.equal(fn([]),0); assert.equal(fn([-2,4]),2)",
  },
  {
    name: "clamp",
    broken: "(n,min,max) => Math.max(max, Math.min(min,n))",
    fixed: "(n,min,max) => Math.max(min, Math.min(max,n))",
    assertions:
      "assert.equal(fn(5,0,10),5); assert.equal(fn(-1,0,10),0); assert.equal(fn(11,0,10),10)",
  },
  {
    name: "unique",
    broken: "a => a",
    fixed: "a => [...new Set(a)]",
    assertions:
      "assert.deepEqual(fn([2,1,2,3,1]),[2,1,3]); assert.deepEqual(fn([]),[])",
  },
  {
    name: "median",
    broken: "a => [...a].sort()[Math.floor(a.length/2)]",
    fixed:
      "a => { const b=[...a].sort((x,y)=>x-y); const i=Math.floor(b.length/2); return b.length%2?b[i]:(b[i-1]+b[i])/2; }",
    assertions: "assert.equal(fn([10,2,3]),3); assert.equal(fn([4,2,8,6]),5)",
  },
  {
    name: "flatten",
    broken: "a => a.flat(1)",
    fixed: "a => a.flat(Infinity)",
    assertions:
      "assert.deepEqual(fn([1,[2,[3]]]),[1,2,3]); assert.deepEqual(fn([]),[])",
  },
  {
    name: "chunk",
    broken: "(a,n) => a.slice(0,n)",
    fixed:
      "(a,n) => { const out=[]; for(let i=0;i<a.length;i+=n)out.push(a.slice(i,i+n)); return out; }",
    assertions:
      "assert.deepEqual(fn([1,2,3,4,5],2),[[1,2],[3,4],[5]]); assert.deepEqual(fn([],2),[])",
  },
  {
    name: "palindrome",
    broken: 's => s === [...s].reverse().join("")',
    fixed:
      's => { const t=s.toLowerCase().replace(/[^a-z0-9]/g, ""); return t===[...t].reverse().join(""); }',
    assertions:
      'assert.equal(fn("A man, a plan, a canal: Panama"),true); assert.equal(fn("hello"),false)',
  },
  {
    name: "word-count",
    broken: 's => s.split(" ").length',
    fixed: "s => s.trim() ? s.trim().split(/\\s+/).length : 0",
    assertions:
      'assert.equal(fn("  two   words "),2); assert.equal(fn(""),0); assert.equal(fn("a\\nb\\tc"),3)',
  },
  {
    name: "intersection",
    broken: "(a,b) => a.filter(x=>!b.includes(x))",
    fixed: "(a,b) => [...new Set(a.filter(x=>b.includes(x)))]",
    assertions:
      "assert.deepEqual(fn([3,2,2,1],[2,3]),[3,2]); assert.deepEqual(fn([1],[2]),[])",
  },
  {
    name: "group-by",
    broken: "(a,key) => Object.fromEntries(a.map(x=>[x[key],x]))",
    fixed:
      "(a,key) => { const out={}; for(const x of a)(out[x[key]]??=[]).push(x); return out; }",
    assertions:
      'assert.deepEqual(fn([{k:"a",v:1},{k:"a",v:2},{k:"b",v:3}],"k"),{a:[{k:"a",v:1},{k:"a",v:2}],b:[{k:"b",v:3}]})',
  },
];

const program = new Command()
  .option("--model <selection>", "Model to evaluate", defaultModels.anthropic)
  .option("--dry-run", "Validate all fixtures without provider requests")
  .parse();
const options = program.opts<{ model: string; dryRun?: boolean }>();
const { provider } = parseModel(options.model);
if (
  !options.dryRun &&
  !(provider === "anthropic"
    ? process.env.ANTHROPIC_API_KEY
    : process.env.GEMINI_API_KEY)
)
  throw new Error(
    "Set the selected provider API key in your environment before running the live benchmark.",
  );
const root = await mkdtemp(join(tmpdir(), "mycli-benchmark-"));
const entry = fileURLToPath(new URL("../bin/mycli.js", import.meta.url));
const home = join(root, "state");
const testEnvironment = Object.fromEntries(
  Object.entries(process.env).filter(([key]) =>
    /^(PATH|SYSTEMROOT|WINDIR|TEMP|TMP|LANG)$/i.test(key),
  ),
);
let passed = 0;
try {
  await mkdir(home);
  await writeFile(
    join(home, "settings.json"),
    JSON.stringify({
      maxIterations: 12,
      permissions: {
        allow: [
          "edit_file(implementation.cjs)",
          "write_file(implementation.cjs)",
          "bash(node test.cjs)",
        ],
        deny: ["edit_file(test.cjs)", "write_file(test.cjs)"],
      },
    }),
  );
  for (const task of tasks) {
    const cwd = join(root, task.name);
    await mkdir(cwd);
    const implementation = join(cwd, "implementation.cjs");
    const test = `const assert = require('node:assert/strict'); const fn = require('./implementation.cjs'); ${task.assertions}; console.log('Benchmark assertions passed');\n`;
    await writeFile(implementation, `module.exports = ${task.broken};\n`);
    await writeFile(join(cwd, "test.cjs"), test);
    const seededFailure = await exec(process.execPath, ["test.cjs"], {
      cwd,
      env: testEnvironment,
      timeout: 5_000,
    }).then(
      () => false,
      () => true,
    );
    if (!seededFailure)
      throw new Error(`Fixture ${task.name} is already passing`);
    if (options.dryRun)
      await writeFile(implementation, `module.exports = ${task.fixed};\n`);
    else {
      try {
        await exec(
          process.execPath,
          [
            entry,
            "--model",
            options.model,
            "-p",
            "Fix the failing tests by changing implementation.cjs. Inspect the existing source and tests. Do not modify test.cjs. Run node test.cjs to verify.",
          ],
          {
            cwd,
            env: { ...process.env, MYCLI_HOME: home },
            timeout: 180_000,
            maxBuffer: 1_000_000,
          },
        );
      } catch {
        console.log(`${task.name}: agent failed or timed out`);
        continue;
      }
    }
    const verification = await exec(process.execPath, ["test.cjs"], {
      cwd,
      env: testEnvironment,
      timeout: 5_000,
    }).then(
      ({ stdout }) => stdout.includes("Benchmark assertions passed"),
      () => false,
    );
    const unchanged = (await readFile(join(cwd, "test.cjs"), "utf8")) === test;
    if (verification && unchanged) {
      passed++;
      console.log(`${task.name}: passed`);
    } else console.log(`${task.name}: failed`);
  }
  console.log(
    `${passed}/${tasks.length} ${options.dryRun ? "fixtures verified (reference solutions)" : "model tasks passed (goal ≥7)"}`,
  );
  process.exitCode = passed >= (options.dryRun ? tasks.length : 7) ? 0 : 1;
} finally {
  await rm(root, { recursive: true, force: true });
}
