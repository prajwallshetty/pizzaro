// Draws the sample menu pictures (public/menu/*.svg). Real photos are uploaded in Settings.
import { writeFileSync } from 'node:fs'

const rng = (s) => () => ((s = (s * 48271) % 2147483647) / 2147483647)
const n = (x) => Math.round(x * 10) / 10

const T = {
  pepperoni: (r) => `<circle r="9.5" fill="#a92f1e"/><circle r="8" fill="#c8432c"/><circle cx="-3" cy="-2" r="1.3" fill="#e27b5d"/><circle cx="3" cy="3" r="1.1" fill="#e27b5d"/>`,
  tomato: () => `<circle r="9" fill="#c93a22"/><circle r="7" fill="#e8674a"/><path d="M0-5V5M-5 0H5" stroke="#f6b79f" stroke-width="2"/>`,
  basil: () => `<path d="M-9 0Q0-9 9 0Q0 9-9 0Z" fill="#2f7d3b"/><path d="M-8 0H8" stroke="#6bb06a" stroke-width="1"/>`,
  olive: () => `<circle r="4.2" fill="none" stroke="#2b2a33" stroke-width="3.2"/>`,
  capsicum: () => `<path d="M-8 3Q0-9 8 3" fill="none" stroke="#3f9a3c" stroke-width="3.4" stroke-linecap="round"/>`,
  redpepper: () => `<path d="M-7 3Q0-7 7 3" fill="none" stroke="#d63a26" stroke-width="3.2" stroke-linecap="round"/>`,
  onion: () => `<path d="M-8 2Q0-8 8 2" fill="none" stroke="#a5497e" stroke-width="2"/><path d="M-5 3Q0-4 5 3" fill="none" stroke="#e2b6d2" stroke-width="1.6"/>`,
  mushroom: () => `<path d="M-8 1Q-8-8 0-8Q8-8 8 1Q4 3 2.5 1V7H-2.5V1Q-4 3-8 1Z" fill="#e9d8bd" stroke="#9c7b56" stroke-width="1.3"/>`,
  corn: () => `<ellipse rx="2.8" ry="3.4" fill="#ffd23c" stroke="#d99b12" stroke-width=".8"/>`,
  paneer: () => `<rect x="-6" y="-6" width="12" height="12" rx="2" fill="#fff3dc" stroke="#dd9a45" stroke-width="1.6"/>`,
  chicken: () => `<path d="M-8-2Q-3-8 4-6Q10-3 7 3Q2 8-5 6Q-10 3-8-2Z" fill="#d58a45"/><path d="M-4-2L4 2M-3 3L2-4" stroke="#a65a22" stroke-width="1.4"/>`,
  tikka: () => `<path d="M-8-2Q-3-8 4-6Q10-3 7 3Q2 8-5 6Q-10 3-8-2Z" fill="#d1522a"/><path d="M-4-2L4 2" stroke="#7e2712" stroke-width="1.6"/>`,
  mozz: () => `<ellipse rx="11" ry="9" fill="#fffaf0"/><ellipse rx="6" ry="4" cx="-2" cy="-1" fill="#fff"/>`,
  blue: () => `<circle r="4" fill="#dfe7ee"/><circle r="1.6" cx="1" fill="#7f9bb5"/>`,
  chili: () => `<path d="M-8 2Q0-4 8-2" fill="none" stroke="#c9241b" stroke-width="3" stroke-linecap="round"/>`,
}

function pizza(seed, tops, { sauce = '#cf4a26', cheese = '#f8cf73', spot = '#fbe2a0', drizzle } = {}) {
  const r = rng(seed)
  const R = 66
  const placed = []
  let out = ''
  for (let i = 0; i < 9; i++) {
    const a = r() * 6.28, d = Math.sqrt(r()) * 50
    out += `<ellipse cx="${n(a ? Math.cos(a) * d : 0)}" cy="${n(Math.sin(a) * d)}" rx="${n(6 + r() * 8)}" ry="${n(5 + r() * 5)}" fill="${spot}"/>`
  }
  for (const [kind, count, gap = 15] of tops)
    for (let i = 0, tries = 0; i < count && tries < 400; tries++) {
      const a = r() * 6.28, d = Math.sqrt(r()) * 47
      const x = Math.cos(a) * d, y = Math.sin(a) * d
      if (placed.some((p) => Math.hypot(p.x - x, p.y - y) < Math.min(gap, p.gap))) continue
      placed.push({ x, y, gap })
      out += `<g transform="translate(${n(x)} ${n(y)}) rotate(${Math.round(r() * 360)})">${T[kind](r)}</g>`
      i++
    }
  if (drizzle) out += `<path d="M-46-22Q-20-34 0-20T46-24M-54 4Q-26-10 0 4T54 0M-44 28Q-20 14 0 28T44 24" fill="none" stroke="${drizzle}" stroke-width="3" stroke-linecap="round"/>`
  const cuts = [0, 45, 90, 135].map((a) => `<path d="M-${R} 0H${R}" transform="rotate(${a + 12})"/>`).join('')
  return `<g transform="translate(120 80)"><circle r="${R + 5}" cy="3" fill="#000" opacity=".08"/><circle r="${R + 4}" fill="#c98a3f"/><circle r="${R + 2}" fill="#e3ad62"/><circle r="${R - 8}" fill="${sauce}"/><circle r="${R - 11}" fill="${cheese}"/>${out}<g stroke="#a8672a" stroke-width="1.1" opacity=".45">${cuts}</g></g>`
}
const glass = (liquid, extra = '') =>
  `<g transform="translate(120 82)"><ellipse cy="60" rx="34" ry="6" fill="#000" opacity=".08"/><path d="M-30-56H30L23 58H-23Z" fill="#eef3f4" stroke="#cbd6d8" stroke-width="2"/><path d="M-27.500-36H27.500L22 55H-22Z" fill="${liquid}"/>${extra}<path d="M10-72L-4 40" stroke="#d8432d" stroke-width="5" stroke-linecap="round"/></g>`
const ice = `<rect x="-20" y="-32" width="17" height="17" rx="3" fill="#fff" opacity=".55" transform="rotate(8)"/><rect x="2" y="-20" width="17" height="17" rx="3" fill="#fff" opacity=".4"/>`
const plate = `<ellipse cx="120" cy="92" rx="92" ry="52" fill="#000" opacity=".06"/><ellipse cx="120" cy="88" rx="92" ry="52" fill="#fff" stroke="#dfe3e0" stroke-width="2"/><ellipse cx="120" cy="87" rx="70" ry="38" fill="#f4f6f4"/>`
const bread = (top) =>
  [[-46, 4], [0, -8], [46, 4], [-22, 26], [24, 26]]
    .map(([x, y]) => `<g transform="translate(${120 + x} ${76 + y})"><rect x="-24" y="-13" width="48" height="28" rx="13" fill="#b9782f"/><rect x="-24" y="-16" width="48" height="26" rx="12" fill="#f0c27a"/>${top}</g>`)
    .join('')
const herbs = `<g fill="#3c8a41"><circle cx="-12" cy="-6" r="1.800"/><circle cx="-2" cy="2" r="1.800"/><circle cx="9" cy="-7" r="1.800"/><circle cx="14" cy="2" r="1.800"/></g>`
const f = rng(5)
const fries = `<ellipse cx="120" cy="146" rx="46" ry="6" fill="#000" opacity=".08"/>${Array.from({ length: 15 }, (_, i) => `<rect x="${82 + i * 5}" y="${n(20 + f() * 26)}" width="8" height="80" rx="2" fill="${i % 2 ? '#f6c445' : '#ffd96b'}" stroke="#d99a22" stroke-width=".8" transform="rotate(${n((i - 7) * 1.8)} 120 130)"/>`).join('')}<path d="M76 72Q120 92 164 72L154 144H86Z" fill="#cf3a26"/><path d="M86 90Q120 104 154 90L152 102Q120 116 88 102Z" fill="#fff" opacity=".9"/>`
const wings = plate + [[-40, 0, 10], [2, -14, -14], [42, 2, 24], [-14, 20, 190], [26, 22, 165]].map(([x, y, a]) => `<g transform="translate(${120 + x} ${84 + y}) rotate(${a})"><rect x="12" y="-4" width="20" height="8" rx="4" fill="#fbf1df"/><path d="M-22 0Q-20-17 0-14Q16-10 17 0Q16 10 0 14Q-20 17-22 0Z" fill="#b8481c"/><path d="M-14-5Q-4-10 6-6" stroke="#ec8a4a" stroke-width="3" fill="none" stroke-linecap="round"/></g>`).join('')

const art = {
  margherita: pizza(11, [['mozz', 7, 26], ['basil', 6, 20]]),
  farmhouse: pizza(22, [['tomato', 5, 24], ['capsicum', 7], ['onion', 7], ['mushroom', 5]]),
  'paneer-tikka': pizza(33, [['paneer', 10, 18], ['capsicum', 6], ['onion', 7]], { cheese: '#f3b65a' }),
  'veggie-supreme': pizza(44, [['tomato', 4, 22], ['olive', 9, 13], ['redpepper', 6], ['capsicum', 6], ['corn', 12, 8]]),
  'corn-cheese': pizza(55, [['mozz', 4, 26], ['corn', 42, 8]]),
  mushroom: pizza(66, [['mushroom', 14, 18], ['basil', 4]], { sauce: '#c7a878', cheese: '#f6e2b0', spot: '#fcf0cf' }),
  'peri-peri-veg': pizza(77, [['redpepper', 9], ['chili', 7], ['onion', 6], ['corn', 8, 9]], { cheese: '#f0a552', spot: '#f7c27c' }),
  'four-cheese': pizza(88, [['mozz', 8, 24], ['blue', 12, 12]], { cheese: '#fbd97f', spot: '#fff0bd' }),
  pepperoni: pizza(99, [['pepperoni', 15, 20]]),
  'bbq-chicken': pizza(101, [['chicken', 10, 19], ['onion', 7]], { sauce: '#8f3a1c', cheese: '#efb863', drizzle: '#7a2d14' }),
  'chicken-tikka': pizza(112, [['tikka', 11, 19], ['capsicum', 6], ['onion', 5]], { cheese: '#f4bd66' }),
  'chicken-supreme': pizza(123, [['chicken', 6, 20], ['pepperoni', 5, 20], ['olive', 8, 13], ['capsicum', 7]]),
  'garlic-bread': plate + bread(herbs),
  'cheesy-garlic-bread': plate + bread(`<path d="M-20-8Q-14-16 0-14Q16-15 20-7Q20 2 12 3Q8 12 4 4Q-8 6-10 12Q-15 6-18 2Z" fill="#ffd35c"/>${herbs}`),
  fries,
  wings,
  cola: glass('#5a2413', ice),
  'lemon-soda': glass('#e6ee9a', `${ice}<circle cx="27" cy="-54" r="15" fill="#f7e04b"/><circle cx="27" cy="-54" r="11" fill="#fdf3a8"/><path d="M27-65V-43M16-54H38M19-62L35-46M35-62L19-46" stroke="#f0d63a" stroke-width="1.500"/>`),
  'cold-coffee': glass('#b98556', `<path d="M-28-36Q-24-56-8-50Q0-64 12-52Q28-54 27-36Z" fill="#fff8ec"/><path d="M-18-42L-6-46M4-50L16-42" stroke="#7b4a24" stroke-width="2.500"/>`),
  water: `<g transform="translate(120 82)"><ellipse cy="62" rx="26" ry="5" fill="#000" opacity=".08"/><rect x="-9" y="-72" width="18" height="12" rx="3" fill="#2d7fc1"/><path d="M-9-58H9V-48Q22-40 22-26V52Q22 60 14 60H-14Q-22 60-22 52V-26Q-22-40-9-48Z" fill="#d5ecf8" stroke="#a5cfe6" stroke-width="2"/><rect x="-22" y="-12" width="44" height="30" fill="#2d7fc1"/><path d="M-13 4Q-6-4 0 4T13 4" fill="none" stroke="#fff" stroke-width="3"/></g>`,
  'lava-cake': `${plate}<path d="M82 58Q120 44 158 58L164 100Q120 116 76 100Z" fill="#5a2c17"/><ellipse cx="120" cy="58" rx="38" ry="11" fill="#74391e"/><path d="M104 58Q120 50 138 58Q144 78 150 98Q158 112 134 112Q110 114 114 100Q118 80 104 58Z" fill="#33150a"/><g fill="#fff" opacity=".8"><circle cx="96" cy="56" r="1.500"/><circle cx="108" cy="52" r="1.500"/><circle cx="144" cy="54" r="1.500"/><circle cx="150" cy="59" r="1.500"/></g>`,
  brownie: `${plate}<path d="M78 66L122 50L166 66L122 84Z" fill="#7a4124"/><path d="M78 66V94L122 114V84Z" fill="#4f2614"/><path d="M166 66V94L122 114V84Z" fill="#5f301a"/><g fill="#e3b878"><ellipse cx="108" cy="64" rx="5" ry="3"/><ellipse cx="130" cy="60" rx="5" ry="3"/><ellipse cx="126" cy="74" rx="5" ry="3"/><ellipse cx="146" cy="67" rx="4" ry="2.500"/></g>`,
}
for (const [name, body] of Object.entries(art))
  writeFileSync(
    new URL(`../public/menu/${name}.svg`, import.meta.url),
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-32 4 304 152">${body}</svg>\n`,
  )
console.log(`${Object.keys(art).length} images`)
