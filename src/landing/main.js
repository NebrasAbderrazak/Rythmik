import { studioTarget } from './forward.js';
import { SOCIAL_LINKS } from './links.js';
import { renderSocials } from './socials.js';
import { createDemo } from './demo.js';

function init() {
  const socials = document.querySelector('[data-socials]');
  if (socials) renderSocials(socials, SOCIAL_LINKS);

  const demo = document.querySelector('[data-demo]');
  if (demo) {
    const calm = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    createDemo(demo, { autoplay: !calm });
  }
}

const target = studioTarget(location.hash);
if (target) location.replace(target);
else init();
