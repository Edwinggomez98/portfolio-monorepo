// Placeholder commiteado para que `ng build` no falle si `set-env.js` no corrió
// (builds en CI/plataforma). Contiene credenciales de desarrollo dummy.
// El pipeline real lo regenera con `npm run build:prod` (scripts/set-env.js),
// que sobreescribe este archivo con API_URL/API_KEY de las variables de entorno.
export const environment = {
  production: true,
  apiUrl: 'http://localhost:3000/api',
  erpApiUrl: '/api',
  apiKey: '',
  formspreeId: '',
};
