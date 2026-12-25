// Override HAT_BACKEND_URL when using a different backend port.
const target = process.env.HAT_BACKEND_URL || 'http://127.0.0.1:4020';
module.exports = {
  '/docs': { target, secure: false, changeOrigin: true },
  '/openapi.json': { target, secure: false, changeOrigin: true },
  '/api': { target, secure: false, changeOrigin: true },
};
