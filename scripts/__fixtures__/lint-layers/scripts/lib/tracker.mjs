// A tool that calls a service is no active check.
export const issue = (key) => fetch(`https://tracker.demo.test/${key}`);
