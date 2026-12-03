"use strict";
module.exports = opts => (req, res, next) => { opts.origin(req.headers.origin, (e, ok) => { if (ok && req.headers.origin) res.set("Access-Control-Allow-Origin", req.headers.origin); next(); }); };
