(function () {
  const stored = window.localStorage.getItem("API_ORIGIN");
  window.API_ORIGIN = stored || 'http://localhost:5001';
  window.API_BASE = window.API_ORIGIN + '/api';
})();
