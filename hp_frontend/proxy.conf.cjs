// Override HAT_BACKEND_URL when port 8000 is already occupied.
const target = process.env.HAT_BACKEND_URL || 'http://127.0.0.1:8027';
module.exports = {
  '/docs': { target, secure: false, changeOrigin: true },
  '/openapi.json': { target, secure: false, changeOrigin: true },
  '/api': { target, secure: false, changeOrigin: true },
};
