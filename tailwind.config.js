/** @type {import('tailwindcss').Config} */
export default {
  content: ['./*.html', './dashboard/*.html', './js/**/*.js'],
  theme: { extend: { colors: { ink: '#172b3a', forest: '#176b55', mint: '#e8f4ef', canvas: '#f7f9f8' }, fontFamily: { sans: ['Inter', 'ui-sans-serif', 'system-ui'] } } },
  plugins: []
};
