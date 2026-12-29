/* [The Toy] Camera — Shared Responsive Navigation */
(function () {
  var DESKTOP_BREAKPOINT = 768;

  // Desktop "Apps" popover dropdown
  var dropdown = document.querySelector('[data-nav-dropdown]');
  var dropdownTrigger = dropdown ? dropdown.querySelector('.nav-dropdown-trigger') : null;

  function setDropdownOpen(open, restoreFocus) {
    if (!dropdown || !dropdownTrigger) return;
    dropdown.classList.toggle('is-open', open);
    dropdownTrigger.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (!open && restoreFocus) {
      dropdownTrigger.focus();
    }
  }

  if (dropdown && dropdownTrigger) {
    dropdownTrigger.addEventListener('click', function (e) {
      e.stopPropagation();
      var isOpen = dropdown.classList.contains('is-open');
      setDropdownOpen(!isOpen, false);
    });

    document.addEventListener('click', function (e) {
      if (!dropdown.contains(e.target)) {
        setDropdownOpen(false, false);
      }
    });
  }

  // Mobile vertical navigation drawer
  var menuToggle = document.getElementById('mobileMenuToggle');
  var drawer = document.getElementById('mobileNavDrawer');
  var menuLabel = menuToggle ? menuToggle.querySelector('.nav-menu-label') : null;
  var backdrop = null;

  if (drawer) {
    backdrop = document.createElement('div');
    backdrop.className = 'nav-backdrop';
    backdrop.setAttribute('aria-hidden', 'true');
    document.body.appendChild(backdrop);
  }

  function setDrawerOpen(open, restoreFocus) {
    if (!menuToggle || !drawer) return;
    drawer.hidden = !open;
    menuToggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    if (menuLabel) {
      menuLabel.textContent = open ? 'Close' : 'Menu';
    }
    if (open) {
      document.documentElement.setAttribute('data-menu-open', 'true');
      setDropdownOpen(false, false);
    } else {
      document.documentElement.removeAttribute('data-menu-open');
      if (restoreFocus) {
        menuToggle.focus();
      }
    }
  }

  if (menuToggle && drawer) {
    menuToggle.addEventListener('click', function () {
      var isOpen = menuToggle.getAttribute('aria-expanded') === 'true';
      setDrawerOpen(!isOpen, false);
    });

    if (backdrop) {
      backdrop.addEventListener('click', function () {
        setDrawerOpen(false, false);
      });
    }

    drawer.addEventListener('click', function (e) {
      if (e.target.closest('a')) {
        setDrawerOpen(false, false);
      }
    });
  }

  // Close menus on Escape
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (dropdown && dropdown.classList.contains('is-open')) {
      setDropdownOpen(false, true);
    }
    if (menuToggle && menuToggle.getAttribute('aria-expanded') === 'true') {
      setDrawerOpen(false, true);
    }
  });

  // Reset mobile drawer when resizing back to desktop
  window.addEventListener('resize', function () {
    if (window.innerWidth > DESKTOP_BREAKPOINT) {
      setDrawerOpen(false, false);
    } else {
      setDropdownOpen(false, false);
    }
  });
})();

/* Cookie-free, privacy-first aggregate analytics beacon */
(function () {
  try {
    var host = (window.location.hostname || '').toLowerCase();
    if (host !== 'thetoycamera.com' && host !== 'www.thetoycamera.com') return;

    var rawPath = (window.location.pathname || '/').toLowerCase();
    if (rawPath === '/stats' || rawPath.indexOf('/stats/') === 0) return;
    if (rawPath === '/upload' || rawPath.indexOf('/upload/') === 0) return;

    try {
      if (window.localStorage && window.localStorage.getItem('ttc_ignore_stats') === '1') return;
    } catch (_) {}

    var ENDPOINT = 'https://thetoycamera-stats.thetoycamera.workers.dev/api/hit';
    var APP_TARGETS = {
      id6851996866: '[The Toy] Infrared Camera',
      id6850572491: '[The Toy] Camera',
      id6841754724: '[The Toy] LUT Camera',
      id6838601674: '[The Toy] Photo Backup',
      id6846998935: '[The Toy] GPS Tagger',
      id6838601676: 'All Studio Apps'
    };

    function send(payload) {
      try {
        var json = JSON.stringify(payload);
        if (navigator.sendBeacon) {
          var blob = new Blob([json], { type: 'text/plain;charset=UTF-8' });
          if (navigator.sendBeacon(ENDPOINT, blob)) return;
        }
        if (window.fetch) {
          window.fetch(ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
            body: json,
            keepalive: true,
            mode: 'cors',
            credentials: 'omit'
          }).catch(function () {});
        }
      } catch (_) {}
    }

    send({
      event_type: 'pageview',
      path: window.location.pathname || '/',
      referrer: document.referrer || ''
    });

    document.addEventListener('click', function (e) {
      try {
        var link = e.target && e.target.closest ? e.target.closest('a[href*="apps.apple.com"]') : null;
        if (!link) return;
        var href = link.getAttribute('href') || '';
        var match = href.match(/id(\d+)/);
        var idKey = match ? 'id' + match[1] : '';
        var target = APP_TARGETS[idKey] || 'App Store Link';
        send({
          event_type: 'outbound',
          path: window.location.pathname || '/',
          target: target,
          referrer: document.referrer || ''
        });
      } catch (_) {}
    }, { passive: true, capture: true });
  } catch (_) {}
})();

