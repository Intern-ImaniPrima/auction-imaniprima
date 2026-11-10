const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = process.argv[2];
const result = [];
function walk(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw new Error('Archive cannot contain symbolic links');
    if (entry.isDirectory()) walk(filename);
    else if (entry.isFile())
      result.push({
        name: path.relative(root, filename),
        bytes: fs.statSync(filename).size,
        sha256: crypto.createHash('sha256').update(fs.readFileSync(filename)).digest('hex')
      });
  }
}
walk(root);
console.log(JSON.stringify(result.sort((a, b) => a.name.localeCompare(b.name))));
