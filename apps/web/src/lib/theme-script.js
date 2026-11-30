// Saved light / dark choice (localStorage dcl.theme), applied by the root layout before the first
// paint. Kept out of lib/theme.js, which is a client module.
export const THEME_KEY = 'dcl.theme';
export const THEME_SCRIPT = `try{if(localStorage.getItem('${THEME_KEY}')==='dark')document.documentElement.classList.add('dark')}catch(e){}`;
