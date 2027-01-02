/**
 * Porovnání barev dresů a doporučení, v čem mají týmy nastoupit. Bez závislostí na stránce.
 */

// Pod touto vzdáleností (CIE76 v prostoru Lab) si jsou barvy na hřišti příliš podobné.
const CLASH_DISTANCE = 36;

function toLab(hex) {
    const [r, g, b] = [1, 3, 5].map(i => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c > 0.04045 ? ((c + 0.055) / 1.055) ** 2.4 : c / 12.92;
    });
    const f = t => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const x = f((r * 0.4124 + g * 0.3576 + b * 0.1805) / 0.95047);
    const y = f(r * 0.2126 + g * 0.7152 + b * 0.0722);
    const z = f((r * 0.0193 + g * 0.1192 + b * 0.9505) / 1.08883);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

// Dres bez zadané barvy se neporovnává.
export function colorsClash(first, second) {
    if (!first?.color || !second?.color) return false;
    const a = toLab(first.color);
    const b = toLab(second.color);
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < CLASH_DISTANCE;
}

const AWAY_ALTERNATIVES = { third: 've třetím dresu', home: 'v domácím dresu' };

/**
 * home a away jsou schválené dresy týmů ({ home, away, third, goalkeeper }).
 * Domácí hrají v domácím, hosté ve venkovním; při podobných barvách se hostům vybere jiný.
 */
export function planMatchKits(home, away, homeName, awayName) {
    const warnings = [];
    let awaySlot = 'away';
    if (colorsClash(home.home, away.away)) {
        const other = Object.keys(AWAY_ALTERNATIVES).find(slot => away[slot] && !colorsClash(home.home, away[slot]));
        awaySlot = other || 'away';
        warnings.push(`Domácí dres (${homeName}) a venkovní dres (${awayName}) mají podobnou barvu. ` +
            (other ? `${awayName} ať nastoupí ${AWAY_ALTERNATIVES[other]}.` : 'Žádný schválený dres hostů se dost neliší.'));
    }
    for (const [kits, name] of [[home, homeName], [away, awayName]]) {
        const clashing = [[home.home, homeName], [away[awaySlot], awayName]]
            .filter(([outfield]) => colorsClash(kits.goalkeeper, outfield)).map(([, team]) => team);
        if (clashing.length) {
            warnings.push(`Brankářský dres (${name}) se podobá dresu hráčů v poli (${clashing.join(', ')}).`);
        }
    }
    return { awaySlot, warnings };
}
