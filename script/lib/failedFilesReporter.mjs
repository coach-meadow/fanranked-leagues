// A node:test reporter that writes the file of every failing test, one per line.
// test-affected adds it beside the spec reporter for a run of shared files, so a
// file that fails only when sharing a process can be run again on its own.
export default async function* failedFiles(source) {
  for await (const event of source) {
    if (event.type === "test:fail" && event.data.file) yield `${event.data.file}\n`;
  }
}
