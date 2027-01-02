// What the active ZAP lane sent, one line per request: the time, the rule that sent it (`-` outside
// the attack), the method and the origin. ZAP's own export keeps only the messages that raised an
// alert, so without this a scan that attacked nothing would look like a clean one. An answer 429 adds
// a line with that status in place of the method: the application turned the attack away unread.
const FileWriter = Java.type('java.io.FileWriter');
const out = new FileWriter('/zap/wrk/active-requests.log', true);

function write(message, what) {
  const request = message.getRequestHeader();
  const uri = request.getURI();
  const rule = request.getHeader('X-ZAP-Scan-ID') || '-';
  const origin = uri.getScheme() + '://' + uri.getAuthority();
  out.write([Date.now(), rule, what, origin].join(' ') + '\n');
  out.flush();
}

function sendingRequest(message) {
  write(message, message.getRequestHeader().getMethod());
}

function responseReceived(message) {
  if (message.getResponseHeader().getStatusCode() === 429) write(message, '429');
}
