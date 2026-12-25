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
