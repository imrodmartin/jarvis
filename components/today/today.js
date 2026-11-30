/**
 * @file
 * Keeps the printed date right on a cached page.
 *
 * The server rendered whatever day it was when the page was built. That may be
 * yesterday by the time someone reads it, so each [data-jarvis-today] is
 * rewritten on load from the visitor's clock, formatted in the SITE's timezone
 * rather than the visitor's.
 */
((Drupal, once) => {
  const OPTIONS = {
    weekday_long: { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' },
    long: { day: 'numeric', month: 'long', year: 'numeric' },
    weekday: { weekday: 'long' },
  };

  Drupal.behaviors.jarvisToday = {
    attach(context) {
      once('jarvis-today', '[data-jarvis-today]', context).forEach((el) => {
        const timeZone = el.dataset.timezone || undefined;
        const options = OPTIONS[el.dataset.format] || OPTIONS.long;
        const locale = document.documentElement.lang || undefined;
        const now = new Date();
        try {
          el.textContent = new Intl.DateTimeFormat(locale, { ...options, timeZone }).format(now);
          // en-CA gives ISO-8601 (YYYY-MM-DD), which is what <time> wants.
          el.setAttribute(
            'datetime',
            new Intl.DateTimeFormat('en-CA', {
              timeZone,
              year: 'numeric',
              month: '2-digit',
              day: '2-digit',
            }).format(now),
          );
        } catch (e) {
          // ponytail: a bad timezone or locale is not worth a broken page —
          // the server-rendered date stays, and it is at most a day stale.
        }
      });
    },
  };
})(Drupal, once);
