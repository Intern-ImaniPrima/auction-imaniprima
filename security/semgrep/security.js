const crypto = require("crypto");
const jwt = require("jsonwebtoken");

function parseConfiguration(source) {
  // ok: no-dynamic-code-execution
  return JSON.parse(source);
}

function executeConfiguration(source) {
  // ruleid: no-dynamic-code-execution
  return eval(source);
}

function compileConfiguration(source) {
  // ruleid: no-dynamic-code-execution
  return new Function(source);
}

function secureHash(value) {
  // ok: no-weak-cryptographic-hash
  return crypto.createHash("sha256").update(value).digest("hex");
}

function weakHash(value) {
  // ruleid: no-weak-cryptographic-hash
  return crypto.createHash("sha1").update(value).digest("hex");
}

function verifiedToken(token, secret) {
  // ok: no-jwt-decode-for-authentication
  return jwt.verify(token, secret);
}

function decodedToken(token) {
  // ruleid: no-jwt-decode-for-authentication
  return jwt.decode(token);
}

function verificationWithoutExpiry(token, secret) {
  // ruleid: no-jwt-expiration-bypass
  return jwt.verify(token, secret, { ignoreExpiration: true });
}

async function safeQuery(prisma, userId) {
  // ok: no-prisma-unsafe-raw-query
  return prisma.$queryRaw`SELECT * FROM users WHERE id = ${userId}`;
}

async function unsafeQuery(prisma, query) {
  // ruleid: no-prisma-unsafe-raw-query
  return prisma.$queryRawUnsafe(query);
}

function insecureAgentOptions() {
  return {
    // ruleid: no-disabled-tls-verification
    rejectUnauthorized: false,
  };
}

function runReport(req, childProcess) {
  const command = req.query.command;
  // ruleid: no-request-data-in-shell-command
  return childProcess.exec(command);
}

function runHealthCheck(childProcess) {
  // ok: no-request-data-in-shell-command
  return childProcess.execFile("/usr/bin/health-check", []);
}

function redirectFromRequest(req, res) {
  const destination = req.query.returnTo;
  // ruleid: no-request-controlled-redirect
  return res.redirect(destination);
}

function redirectToDashboard(res) {
  // ok: no-request-controlled-redirect
  return res.redirect("/dashboard");
}

function redirectToConfiguredStorage(req, res, config) {
  // ok: no-request-controlled-redirect
  return res.redirect(validateStorageRedirect(req.query.destination, config));
}

function createUserFromRequest(prisma, req) {
  // ruleid: no-prisma-request-body-mass-assignment
  return prisma.user.create({ data: req.body });
}

function createValidatedUser(prisma, input) {
  // ok: no-prisma-request-body-mass-assignment
  return prisma.user.create({ data: { email: input.email, name: input.name } });
}

function insecureCors(cors) {
  // ruleid: no-wildcard-cors-origin
  return cors({ origin: "*" });
}

function allowlistedCors(cors, allowedOrigins) {
  // ok: no-wildcard-cors-origin
  return cors({
    origin: (origin, callback) =>
      callback(null, allowedOrigins.includes(origin)),
  });
}
