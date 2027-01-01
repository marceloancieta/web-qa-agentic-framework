// A fetch the file declares is its own function, not a request.
const fetch = (name) => new Map([['status', 200]]).get(name);
export const status = fetch('status');
