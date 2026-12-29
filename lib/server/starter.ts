import type { Tx } from './db'

// An example menu someone can choose to load on an empty system. Nothing here
// is ever added on its own.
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

const COMBOS: [string, number, [slot: string, options: [string, number | null, number][]][]][] = [
  ['Meal for One', 399, [
    ['Pizza', [['Margherita', 1, 0], ['Farmhouse', 1, 60], ['Chicken Tikka', 1, 120]]],
    ['Side', [['Garlic Bread', null, 0], ['French Fries', null, 0]]],
    ['Drink', [['Cola', null, 0], ['Lemon Soda', null, 0]]],
  ]],
]

export async function addStarterMenu(tx: Tx) {
  const sizes: { id: number }[] = []
  for (const [i, [name, short]] of [['Small 7"', 'S'], ['Medium 10"', 'M'], ['Large 12"', 'L']].entries())
    sizes.push(await tx.size.create({ data: { name, short, sort: i } }))
  const bySize = (r: number[]) => ({ create: r.map((v, i) => ({ sizeId: sizes[i].id, price: v * 100 })) })

  const groups: { id: number }[] = []
  for (const [i, [name, kind, max]] of ([['Crust', 'crust', 1], ['Toppings', 'topping', 10]] as const).entries())
    groups.push(
      await tx.modifierGroup.create({
        data: {
          name, max, sort: i,
          modifiers: { create: ADDONS.filter((a) => a[0] === kind).map(([, n, isVeg, r], sort) => ({ name: n, isVeg, price: r[0] * 100, sort, prices: bySize(r) })) },
        },
      }),
    )

  const pizza = await tx.category.create({ data: { name: 'Pizza' } })
  const categories = new Map<string, number>()
  const products = new Map<string, number>()
  const category = async (name: string, parentId?: number) => {
    if (!categories.has(name)) categories.set(name, (await tx.category.create({ data: { name, parentId, sort: categories.size + 1 } })).id)
    return categories.get(name)!
  }
  for (const [i, [c, name, image, isVeg, r]] of PIZZAS.entries()) {
    const p = await tx.product.create({
      data: {
        categoryId: await category(c, pizza.id), name, image: `/menu/${image}.svg`, isVeg, allowHalf: true, sort: i, hsn: '996331',
        prices: bySize(r), groups: { create: groups.map((g) => ({ groupId: g.id })) },
      },
    })
    products.set(name, p.id)
  }
  for (const [i, [c, name, image, isVeg, r]] of SIMPLE.entries()) {
    const p = await tx.product.create({ data: { categoryId: await category(c), name, image: `/menu/${image}.svg`, isVeg, price: r * 100, sort: i, hsn: '996331' } })
    products.set(name, p.id)
  }
  for (const [name, price, slots] of COMBOS)
    await tx.product.create({
      data: {
        categoryId: await category('Combos'), name, price: price * 100, isCombo: true, hsn: '996331',
        slots: {
          create: slots.map(([slot, options], sort) => ({
            name: slot, sort,
            options: { create: options.map(([p, size, extra]) => ({ productId: products.get(p)!, sizeId: size === null ? null : sizes[size].id, extra: extra * 100 })) },
          })),
        },
      },
    })
}
