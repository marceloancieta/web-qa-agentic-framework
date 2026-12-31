// Shared by the tests of the documents that show how to install.

/** The install commands of a document's code blocks that let a dependency run code. */
export function openInstalls(markdown) {
  const blocks = [...markdown.matchAll(/^ *```sh\r?\n([\s\S]*?)^ *```/gm)].map(([, code]) => code);
  return blocks
    .flatMap((code) => code.split(/\r?\n|&&/))
    .map((line) => line.trim())
    .filter((line) => /^npm (?:ci|install|i)\b/.test(line) && !/ --ignore-scripts\b/.test(line));
}
