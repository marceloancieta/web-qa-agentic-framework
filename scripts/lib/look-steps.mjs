// The steps of a look (`npm run app:look -- --step '<step>'`): what a person would do with the page's
// controls, one control each, by role and accessible name as an app map writes them.
//
//   click button "Filters"          hover link "Help"          press Escape
//   fill searchbox "Search" with juice                         select combobox "Sort by" option Price
//
// The text after `with` and `option` goes to the end of the step.

export const STEP_HELP =
  'a step is one of: click|hover <role> "<name>", fill <role> "<name>" with <text>, ' +
  'select <role> "<name>" option <label>, press <key>';

const CONTROL = String.raw`([a-z]+) "((?:[^"\\]|\\.)+)"`;
const FORMS = [
  [new RegExp(`^(click|hover) ${CONTROL}$`), ([action, role, name]) => ({ action, role, name })],
  [
    new RegExp(`^(fill) ${CONTROL} with (.+)$`),
    ([action, role, name, value]) => ({ action, role, name, value }),
  ],
  [
    new RegExp(`^(select) ${CONTROL} option (.+)$`),
    ([action, role, name, value]) => ({ action, role, name, value }),
  ],
  [/^(press) (\S+)$/, ([action, value]) => ({ action, value })],
];

/** One step as `{ action, role?, name?, value? }`; throws with the forms a step can take. */
export function parseStep(text) {
  for (const [form, read] of FORMS) {
    const match = form.exec(text.trim());
    if (!match) continue;
    const step = read(match.slice(1));
    return step.name ? { ...step, name: step.name.replace(/\\(.)/g, '$1') } : step;
  }
  throw new Error(`cannot read the step ${JSON.stringify(text)}: ${STEP_HELP}.`);
}
