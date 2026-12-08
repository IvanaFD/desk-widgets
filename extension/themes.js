// SPDX-License-Identifier: GPL-3.0-or-later
// Colour themes shared by the extension and the preferences window.

// accent: buttons, today, check boxes · light: titles and highlighted text
export const THEMES = {
    pink: {accent: '#c8246b', light: '#ec6a9f'},
    blue: {accent: '#3584e4', light: '#78aeed'},
    green: {accent: '#26a269', light: '#57e389'},
    purple: {accent: '#9141ac', light: '#c061cb'},
    orange: {accent: '#e66100', light: '#ffa348'},
    graphite: {accent: '#6f8396', light: '#a8b6c4'},
};

// GNOME (libadwaita) accent colours, for the "system" theme
export const SYSTEM_ACCENTS = {
    blue: '#3584e4',
    teal: '#2190a4',
    green: '#3a944a',
    yellow: '#c88800',
    orange: '#ed5b00',
    red: '#e62d42',
    pink: '#d56199',
    purple: '#9141ac',
    slate: '#6f8396',
};

export function hexToRgb(hex) {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex([r, g, b]) {
    return `#${[r, g, b].map(v => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`;
}

// mix(a, b, t): t = 0 → a, t = 1 → b
export function mix(a, b, t) {
    const x = hexToRgb(a), y = hexToRgb(b);
    return rgbToHex(x.map((v, i) => v + (y[i] - v) * t));
}
