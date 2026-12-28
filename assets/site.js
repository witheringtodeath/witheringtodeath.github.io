// witheringtodeath_ projects: download links and gentle reveal-on-scroll.
(function () {
  // The apps are attached to the newest GitHub release. These are their names from 2.8 on.
  // On github.io the user and repository come from the address; set SITE_REPO ("user/repo") if you use your own domain.
  var SITE_REPO = '';
  var ASSET = 'SongCSI-mac-arm64.zip';
  function repo() {
    if (SITE_REPO) return SITE_REPO;
    var host = location.hostname;
    if (!/\.github\.io$/i.test(host)) return '';
    var user = host.split('.')[0], first = location.pathname.split('/').filter(Boolean)[0] || '';
    var isPage = !first || first === 'song-csi' || first === 'coop-radar' || first === 'savings-tracker' || first === 'news' || /\.html?$/i.test(first);
    return user + '/' + (isPage ? user + '.github.io' : first);
  }
  var r = repo();
  document.querySelectorAll('[data-download]').forEach(function (a) {
    if (r) {
      a.href = 'https://github.com/' + r + '/releases/latest/download/' + ASSET;
    } else {
      a.title = 'The download link works once the site is on GitHub Pages with a release attached.';
    }
  });
  var WIN = { exe: 'SongCSI-Setup-win-x64.exe', zip: 'SongCSI-win-x64.zip' };
  document.querySelectorAll('[data-download-win]').forEach(function (a) { if (r) a.href = 'https://github.com/' + r + '/releases/latest/download/' + WIN.exe; });
  document.querySelectorAll('[data-download-win-zip]').forEach(function (a) { if (r) a.href = 'https://github.com/' + r + '/releases/latest/download/' + WIN.zip; });
  // The files of the newest release, whatever they are called there. If GitHub doesn't answer, the links above stay.
  if (r && window.fetch) fetch('https://api.github.com/repos/' + r + '/releases/latest').then(function (x) { return x.ok ? x.json() : null; }).then(function (rel) {
    var find = function (re) { var a = ((rel && rel.assets) || []).filter(function (f) { return re.test(f.name); })[0]; return a && a.browser_download_url; };
    [['[data-download]', /mac.*\.zip$/i], ['[data-download-win]', /win.*\.exe$/i], ['[data-download-win-zip]', /win.*\.zip$/i]].forEach(function (p) { var u = find(p[1]); if (u) document.querySelectorAll(p[0]).forEach(function (a) { a.href = u; }); });
  }).catch(function () {});
  // on a Windows PC, the Windows download is the main button
  if (/Windows/i.test(navigator.userAgent)) document.querySelectorAll('[data-download-win]').forEach(function (w) {
    var row = w.parentNode, mac = row && row.querySelector('[data-download]');
    if (!mac || !mac.classList.contains('primary')) return;
    mac.classList.remove('primary'); w.classList.add('primary'); row.insertBefore(w, mac);
  });
  document.querySelectorAll('[data-releases]').forEach(function (a) { a.href = r ? 'https://github.com/' + r + '/releases' : '#get-it'; });

  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (es) { es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }); }, { rootMargin: '0px 0px -8% 0px' });
    document.querySelectorAll('.reveal').forEach(function (el) { io.observe(el); });
  } else document.querySelectorAll('.reveal').forEach(function (el) { el.classList.add('in'); });
})();
