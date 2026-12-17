// The one JSON response shape for /api routes: { data, error }.
// Success: { data: <payload>, error: null }. Failure: { data: null, error: '<safe message>' }.
// One shape everywhere means the frontend handles every response the same way.

function sendData(res, data, status = 200) {
  return res.status(status).json({ data, error: null });
}

function sendError(res, status, message) {
  return res.status(status).json({ data: null, error: message });
}

module.exports = { sendData, sendError };
