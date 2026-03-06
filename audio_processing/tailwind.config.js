/** @type {import('tailwindcss').Config} */
export default {
    content: [
        "./index.html",
        "./src/**/*.{js,ts,jsx,tsx}",
    ],
    theme: {
        extend: {
            colors: {
                charcoal: '#36454F',
                slate: {
                    DEFAULT: '#708090',
                    light: '#D3D3D3',
                },
            },
            fontFamily: {
                sans: ['"Noto Sans"', 'sans-serif'],
            },
        },
    },
    plugins: [],
}
