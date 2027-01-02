// An active rule of ZAP for the lane `zap-active`: it puts the address of the witness into each
// parameter. The path says which parameter of which request it went into, so a request that reaches
// the witness names the defect, also when the page shows nothing of it.
function scanNode() {}

function scan(helper, message, parameter) {
  const request = message.getRequestHeader();
  const where = [request.getMethod(), request.getURI().getPath(), parameter]
    .map((part) => encodeURIComponent(String(part)))
    .join('/');
  const attack = message.cloneRequest();
  helper.setParam(attack, parameter, 'http://zap-witness:8000/' + where);
  helper.sendAndReceive(attack, false, false);
}
