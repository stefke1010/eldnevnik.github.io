module.exports = function (req, res) {
  try {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.statusCode = 200;
    res.end(JSON.stringify({
      ok: true,
      url: req.url || "/",
      method: req.method || "GET",
      time: new Date().toISOString(),
      msg: "alive"
    }));
  } catch (e) {
    res.statusCode = 500;
    res.end(String(e && e.message ? e.message : e));
  }
};
