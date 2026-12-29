import type { Database } from 'better-sqlite3'

// A sample menu so the till works the moment it starts. Edit it in Settings.
const PIZZAS: [category: string, name: string, image: string, veg: boolean, rupees: number[]][] = [
  ['Veg Pizza', 'Margherita', 'margherita', true, [149, 279, 429]],
  ['Veg Pizza', 'Farmhouse', 'farmhouse', true, [199, 379, 569]],
  ['Veg Pizza', 'Paneer Tikka', 'paneer-tikka', true, [219, 409, 609]],
  ['Veg Pizza', 'Veggie Supreme', 'veggie-supreme', true, [229, 429, 639]],
  ['Veg Pizza', 'Corn & Cheese', 'corn-cheese', true, [179, 339, 509]],
  ['Veg Pizza', 'Mushroom Truffle', 'mushroom', true, [239, 449, 669]],
  ['Veg Pizza', 'Peri Peri Veg', 'peri-peri-veg', true, [209, 389, 579]],
  ['Veg Pizza', 'Four Cheese', 'four-cheese', true, [249, 469, 699]],
  ['Chicken Pizza', 'Chicken Pepperoni', 'pepperoni', false, [259, 489, 729]],
  ['Chicken Pizza', 'BBQ Chicken', 'bbq-chicken', false, [249, 469, 699]],
  ['Chicken Pizza', 'Chicken Tikka', 'chicken-tikka', false, [249, 469, 699]],
  ['Chicken Pizza', 'Chicken Supreme', 'chicken-supreme', false, [279, 519, 769]],
]
const SIMPLE: [string, string, string, boolean, number][] = [
  ['Sides', 'Garlic Bread', 'garlic-bread', true, 99],
  ['Sides', 'Cheesy Garlic Bread', 'cheesy-garlic-bread', true, 139],
  ['Sides', 'French Fries', 'fries', true, 89],
  ['Sides', 'Chicken Wings', 'wings', false, 189],
  ['Drinks', 'Cola', 'cola', true, 60],
  ['Drinks', 'Lemon Soda', 'lemon-soda', true, 60],
  ['Drinks', 'Cold Coffee', 'cold-coffee', true, 110],
  ['Drinks', 'Water Bottle', 'water', true, 20],
  ['Desserts', 'Choco Lava Cake', 'lava-cake', true, 99],
  ['Desserts', 'Brownie', 'brownie', true, 89],
]
const ADDONS: ['crust' | 'topping', string, boolean, number[]][] = [
  ['crust', 'Thin Crust', true, [0, 0, 0]],
  ['crust', 'Cheese Burst', true, [60, 90, 130]],
  ['crust', 'Pan Crust', true, [30, 50, 70]],
  ['topping', 'Extra Cheese', true, [40, 60, 80]],
  ['topping', 'Paneer', true, [40, 60, 80]],
  ['topping', 'Mushroom', true, [30, 45, 60]],
  ['topping', 'Black Olives', true, [30, 45, 60]],
  ['topping', 'Jalapeno', true, [25, 40, 55]],
  ['topping', 'Capsicum', true, [20, 30, 40]],
  ['topping', 'Onion', true, [20, 30, 40]],
  ['topping', 'Sweet Corn', true, [25, 40, 55]],
  ['topping', 'Chicken', false, [50, 75, 100]],
  ['topping', 'Pepperoni', false, [60, 90, 120]],
]

export function seedMenu(db: Database) {
  const size = db.prepare('INSERT INTO sizes (name, short, sort) VALUES (?, ?, ?)')
  const sizeIds = [['Small 7"', 'S'], ['Medium 10"', 'M'], ['Large 12"', 'L']].map(
    ([n, s], i) => size.run(n, s, i).lastInsertRowid,
  )
  const bySize = (r: number[]) => JSON.stringify(Object.fromEntries(r.map((v, i) => [sizeIds[i], v * 100])))

  const cat = db.prepare('INSERT INTO categories (name, sort) VALUES (?, ?)')
  const catId = new Map<string, number | bigint>()
  for (const [c] of [...PIZZAS, ...SIMPLE])
    if (!catId.has(c)) catId.set(c, cat.run(c, catId.size).lastInsertRowid)

  const product = db.prepare(
    `INSERT INTO products (category_id, name, image, is_veg, price, prices, customizable, sort)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
  PIZZAS.forEach(([c, name, img, veg, r], i) =>
    product.run(catId.get(c), name, `/menu/${img}.svg`, +veg, null, bySize(r), 1, i),
  )
  SIMPLE.forEach(([c, name, img, veg, r], i) =>
    product.run(catId.get(c), name, `/menu/${img}.svg`, +veg, r * 100, '{}', 0, i),
  )
  const addon = db.prepare('INSERT INTO addons (kind, name, is_veg, price, prices, sort) VALUES (?, ?, ?, ?, ?, ?)')
  ADDONS.forEach(([kind, name, veg, r], i) => addon.run(kind, name, +veg, r[0] * 100, bySize(r), i))
}
