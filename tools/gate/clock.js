// test only: the server's clock runs ahead by the number of milliseconds written in CLOCK_FILE
const fs = require("fs"), Real = Date; let off = 0;
const read = () => { try { off = +fs.readFileSync(process.env.CLOCK_FILE, "utf8") || 0; } catch {} }; read(); setInterval(read, 150).unref();
globalThis.Date = class extends Real { constructor(...a) { if (a.length) super(...a); else super(Real.now() + off); } static now() { return Real.now() + off; } };
const realSI = setInterval; globalThis.setInterval = (f, ms, ...a) => realSI(f, ms === 60000 ? 800 : ms, ...a); // the check that runs every minute: here every 0.8 seconds
