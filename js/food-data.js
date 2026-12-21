/*
 * Food data for the Food page: a built-in table of common foods
 * (nutrition per 100 g, piece weights, how long they keep), unit
 * conversion, the ingredient-line parser and healthy swaps.
 * Nutrition values are rounded averages from standard food tables
 * (USDA / NZ FOODfiles style). Prices are never built in: they come
 * from what you type.
 */
(function () {
  'use strict';

  // name | aliases (comma) | kcal | protein | fat | sat fat | carbs | sugars | fibre | salt | group | g per piece | g per ml | keeps (days)
  const RAW = `
onion|onions,brown onion,red onion,brown onions,red onions|40|1.1|0.1|0|9.3|4.2|1.7|0|veg|150|1|30
garlic|garlic clove,garlic cloves,cloves garlic,clove garlic,garlic bulb|149|6.4|0.5|0.1|33|1|2.1|0|veg|50|1|45
carrot|carrots|41|0.9|0.2|0|9.6|4.7|2.8|0.2|veg|70|1|21
potato|potatoes,spuds|77|2|0.1|0|17|0.8|2.2|0|veg|200|1|21
kumara|sweet potato,sweet potatoes,kūmara|86|1.6|0.1|0|20|4.2|3|0.1|veg|250|1|21
tomato|tomatoes,fresh tomatoes,cherry tomatoes|18|0.9|0.2|0|3.9|2.6|1.2|0|veg|120|1|7
canned tomatoes|chopped tomatoes,tinned tomatoes,diced tomatoes,tomatoes canned,can tomatoes,tin tomatoes,crushed tomatoes|21|1.1|0.2|0|3.5|2.7|1|0.3|veg|400|1|540
passata|tomato passata|24|1.3|0.2|0|4.5|3.5|1.2|0.3|veg|0|1.03|365
tomato paste|tomato puree|82|4.3|0.5|0.1|19|12|4.1|0.2|veg|0|1.1|180
broccoli||34|2.8|0.4|0|6.6|1.7|2.6|0.1|veg|350|1|7
cauliflower||25|1.9|0.3|0|5|1.9|2|0.1|veg|600|1|7
cabbage|red cabbage,green cabbage|25|1.3|0.1|0|5.8|3.2|2.5|0|veg|1000|1|21
spinach|baby spinach,fresh spinach|23|2.9|0.4|0.1|3.6|0.4|2.2|0.2|veg|0|1|5
frozen spinach||28|3.6|0.6|0.1|4|0.5|2.9|0.2|veg|0|1|180
kale||49|4.3|0.9|0.1|8.8|2.3|3.6|0.1|veg|0|1|5
silverbeet|chard,swiss chard|19|1.8|0.2|0|3.7|1.1|1.6|0.5|veg|0|1|5
frozen peas|peas,green peas|81|5.4|0.4|0.1|14|5.7|5.1|0|veg|0|1|180
frozen mixed vegetables|mixed veg,mixed vegetables,frozen veg,frozen vegetables,stir fry vegetables|65|3|0.5|0.1|12|3|4|0.1|veg|0|1|180
lettuce|salad leaves,mixed salad,salad,cos lettuce,iceberg lettuce|15|1.4|0.2|0|2.9|0.8|1.3|0|veg|400|1|5
cucumber|cucumbers|16|0.7|0.1|0|3.6|1.7|0.5|0|veg|300|1|7
capsicum|bell pepper,bell peppers,red pepper,green pepper,yellow pepper,red capsicum,capsicums|31|1|0.3|0|6|4.2|2.1|0|veg|150|1|7
courgette|zucchini,courgettes|17|1.2|0.3|0.1|3.1|2.5|1|0|veg|200|1|7
mushrooms|mushroom,button mushrooms|22|3.1|0.3|0|3.3|2|1|0|veg|20|1|5
pumpkin|butternut,butternut squash,squash|40|1|0.1|0|10|3|2|0|veg|1500|1|30
sweetcorn|corn,canned corn,corn kernels|80|2.9|1.2|0.2|16|5|2|0.5|veg|0|1|365
celery|celery stick,celery sticks|16|0.7|0.2|0|3|1.3|1.6|0.2|veg|40|1|14
leek|leeks|61|1.5|0.3|0|14|3.9|1.8|0|veg|300|1|10
green beans|beans fresh,runner beans|31|1.8|0.2|0|7|3.3|2.7|0|veg|0|1|7
avocado|avocados|160|2|15|2.1|8.5|0.7|6.7|0|veg|170|1|5
ginger|fresh ginger|80|1.8|0.8|0.2|18|1.7|2|0|veg|30|1|21
spring onion|spring onions,scallion,scallions,green onion|32|1.8|0.2|0|7.3|2.3|2.6|0|veg|15|1|7
beetroot|beets,canned beetroot|43|1.6|0.2|0|10|7|2.8|0.2|veg|150|1|14
fresh herbs|parsley,coriander,cilantro,basil,mint,fresh parsley,fresh coriander,fresh basil|36|3|0.8|0.1|6|0.9|3.3|0.1|veg|0|1|5
banana|bananas|89|1.1|0.3|0.1|23|12|2.6|0|fruit|120|1|5
apple|apples|52|0.3|0.2|0|14|10|2.4|0|fruit|180|1|21
pear|pears|57|0.4|0.1|0|15|10|3.1|0|fruit|180|1|10
orange|oranges|47|0.9|0.1|0|12|9|2.4|0|fruit|180|1|14
mandarin|mandarins|53|0.8|0.3|0|13|11|1.8|0|fruit|90|1|10
lemon|lemons,lime,limes,lemon juice,lime juice|29|1.1|0.3|0|9.3|2.5|2.8|0|fruit|100|1|14
kiwifruit|kiwi,kiwifruits|61|1.1|0.5|0|15|9|3|0|fruit|75|1|14
strawberries|strawberry|32|0.7|0.3|0|7.7|4.9|2|0|fruit|15|1|4
blueberries|blueberry,fresh blueberries|57|0.7|0.3|0|14|10|2.4|0|fruit|0|1|7
frozen berries|berries,mixed berries,frozen blueberries,frozen mixed berries|50|0.7|0.3|0|12|8|2.5|0|fruit|0|1|180
raisins|sultanas,dried fruit|299|3.1|0.5|0.1|79|59|3.7|0|fruit|0|1|365
rice|white rice,jasmine rice,basmati rice,long grain rice|360|7|0.6|0.2|79|0.1|1.3|0|grain|0|0.85|365
brown rice||362|7.5|2.7|0.5|76|0.7|3.4|0|grain|0|0.85|180
pasta|spaghetti,penne,macaroni,fusilli,dried pasta,lasagne sheets|358|12.5|1.5|0.3|72|3|3.2|0|grain|0|0.5|365
wholemeal pasta|wholewheat pasta,whole wheat pasta|348|13|2.5|0.4|65|3|8|0|grain|0|0.5|365
noodles|egg noodles,instant noodles,ramen noodles|384|14|4.4|1|71|2|3.3|0.2|grain|0|0.5|365
oats|rolled oats,porridge oats,oatmeal,porridge|379|13|6.5|1.1|60|1|10|0|grain|0|0.4|365
muesli|granola|380|10|8|2|62|20|8|0.1|grain|0|0.45|180
weetbix|weet-bix,wheat biscuits,weetabix|352|12|1.4|0.3|67|3|11|0.7|grain|17|1|365
bread|white bread,sliced bread,toast bread|265|9|3.2|0.7|49|5|2.7|1|grain|35|1|7
wholemeal bread|wholegrain bread,brown bread,whole wheat bread,grain bread|247|13|3.4|0.7|41|6|7|0.9|grain|38|1|7
tortillas|tortilla,wraps,wrap|306|8|8|3|50|3|3|1.2|grain|60|1|21
flour|plain flour,all purpose flour,white flour,self raising flour|364|10|1|0.2|76|0.3|2.7|0|grain|0|0.55|365
couscous||376|13|0.6|0.1|77|0|5|0|grain|0|0.65|365
quinoa||368|14|6|0.7|64|0|7|0|grain|0|0.8|365
lentils|red lentils,dried lentils,brown lentils,green lentils|352|25|1.1|0.2|60|2|11|0|legume|0|0.85|365
canned lentils|tinned lentils|90|7|0.5|0.1|13|1|4|0.4|legume|400|1|540
chickpeas|canned chickpeas,tinned chickpeas,can chickpeas|120|7|2.5|0.3|16|0.5|5|0.5|legume|400|1|540
dried chickpeas||364|19|6|0.6|61|11|17|0|legume|0|0.8|365
canned beans|kidney beans,black beans,cannellini beans,mixed beans,beans,butter beans,tinned beans|100|7|0.5|0.1|15|0.5|6|0.5|legume|400|1|540
baked beans||78|4.8|0.4|0.1|13|5|3.7|0.6|legume|420|1|540
tofu|firm tofu|120|12|7|1|2|0.5|1|0|legume|0|1|21
silken tofu|soft tofu|55|5|2.7|0.4|2|1|0.3|0|legume|0|1|21
tempeh||192|20|11|2.2|7.6|0.5|5|0|legume|0|1|14
soy mince|plant mince,vegan mince,meat free mince,plant based mince|160|17|6|0.8|6|1|5|1|legume|0|1|180
tvp|textured vegetable protein,dried soy mince,soy chunks|330|50|1.2|0.2|30|7|17|0|legume|0|0.6|365
seitan|wheat gluten|140|25|2|0.3|6|0.5|1|1.2|legume|0|1|10
edamame|frozen edamame,soy beans,soybeans|121|12|5|0.6|9|2|5|0|legume|0|0.6|180
peanut butter||588|25|50|10|20|9|6|0.9|nut|0|1|180
peanuts||567|26|49|7|16|4|8.5|0|nut|0|0.6|180
almonds||579|21|50|3.8|22|4.4|12.5|0|nut|0|0.6|180
walnuts||654|15|65|6|14|2.6|6.7|0|nut|0|0.5|180
mixed nuts|nuts|600|18|53|7|20|4|7|0.5|nut|0|0.6|180
seeds|sunflower seeds,pumpkin seeds,mixed seeds|584|21|51|4.5|20|2.6|8.6|0|nut|0|0.6|180
chia seeds|chia|486|17|31|3.3|42|0|34|0|nut|0|0.65|365
chicken breast|chicken breasts,chicken fillet,chicken fillets|120|22.5|2.6|0.6|0|0|0|0.15|meat|200|1|3
chicken thigh|chicken thighs,boneless chicken thighs,chicken|160|18|9.3|2.6|0|0|0|0.2|meat|120|1|3
whole chicken|roast chicken||215|18.6|15|4.3|0|0|0|0.2|meat|1600|1|3
beef mince|mince,ground beef,minced beef,premium mince|250|17|20|8|0|0|0|0.2|meat|0|1|2
lean beef mince|lean mince,extra lean mince|137|21|5|2|0|0|0|0.2|meat|0|1|2
beef steak|steak,rump steak,sirloin,stewing beef,beef|180|21|10|4|0|0|0|0.15|meat|200|1|3
pork mince|ground pork|263|17|21|8|0|0|0|0.2|meat|0|1|2
pork chops|pork chop,pork steak,pork|172|21|9|3.2|0|0|0|0.15|meat|150|1|3
lamb|lamb chops,lamb leg,lamb mince|230|17|18|8|0|0|0|0.2|meat|150|1|3
sausages|sausage,snarlers|300|12|25|9|5|1.5|0.5|1.8|meat|60|1|5
bacon|bacon rashers,streaky bacon,middle bacon|280|14|24|8.5|1|0|0|3|meat|25|1|10
ham|sliced ham,ham slices|145|21|5|1.7|1.5|1|0|2.5|meat|20|1|7
canned tuna|tuna,tinned tuna,tuna in water,can tuna|116|26|1|0.3|0|0|0|0.9|fish|185|1|1000
canned salmon|tinned salmon|150|21|7|1.5|0|0|0|0.9|fish|210|1|1000
salmon|salmon fillet,salmon fillets,fresh salmon|208|20|13|3|0|0|0|0.15|fish|150|1|2
white fish|fish fillets,fish,hoki,cod,tarakihi,snapper,gurnard|82|18|0.7|0.1|0|0|0|0.2|fish|150|1|2
frozen fish|frozen fish fillets|90|18|1.5|0.3|0|0|0|0.3|fish|120|1|180
sardines|canned sardines,tinned sardines|208|25|11|1.5|0|0|0|0.9|fish|110|1|1000
eggs|egg,free range eggs|143|12.6|9.5|3.1|0.7|0.4|0|0.36|egg|55|1|28
milk|whole milk,full cream milk,blue milk,standard milk|64|3.3|3.6|2.3|4.8|4.8|0|0.1|dairy|0|1.03|7
trim milk|skim milk,light milk,lite milk,low fat milk,skimmed milk|35|3.6|0.1|0.1|5|5|0|0.1|dairy|0|1.03|7
oat milk|soy milk,almond milk,plant milk|46|1|1.5|0.2|7|4|0.8|0.1|dairy|0|1.03|7
cheese|cheddar,tasty cheese,edam,grated cheese,colby|403|25|33|21|1.3|0.5|0|1.8|dairy|0|0.45|42
parmesan|parmesan cheese|431|38|29|19|4|0.9|0|1.6|dairy|0|0.4|60
mozzarella||280|22|20|13|2.2|1|0|1|dairy|0|0.45|21
feta|feta cheese|264|14|21|15|4|4|0|2.7|dairy|0|0.6|21
cottage cheese||98|11|4.3|1.7|3.4|2.7|0|0.9|dairy|0|1|10
cream cheese||342|6|34|19|4|3|0|0.8|dairy|0|1|21
yoghurt|yogurt,plain yoghurt,natural yoghurt,plain yogurt,natural yogurt|61|3.5|3.3|2.1|4.7|4.7|0|0.1|dairy|0|1.03|14
greek yoghurt|greek yogurt|97|9|5|3.2|4|4|0|0.1|dairy|0|1.03|14
soy yoghurt|soy yogurt,plant yoghurt,coconut yoghurt,vegan yoghurt|55|4|2.3|0.4|3|1|0.8|0.1|dairy|0|1.03|14
butter||717|0.9|81|51|0.1|0.1|0|1.5|fat|0|0.96|60
cream|thickened cream,cooking cream,heavy cream,double cream|340|2.1|36|23|2.9|2.9|0|0.1|dairy|0|1|10
sour cream||198|2.4|19|12|4.6|3.5|0|0.1|dairy|0|1|14
olive oil|extra virgin olive oil|884|0|100|14|0|0|0|0|fat|0|0.92|365
coconut oil||892|0|99|82|0|0|0|0|fat|0|0.92|365
vegetable oil|oil,canola oil,sunflower oil,rice bran oil|884|0|100|7.4|0|0|0|0|fat|0|0.92|365
margarine|spread,olive spread|530|0.2|59|13|0.6|0.5|0|1.2|fat|0|0.96|60
lite coconut milk|light coconut milk,reduced fat coconut milk|110|1.2|11|10|2.5|1.5|0|0.04|fat|400|1|540
coconut milk|canned coconut milk|197|2|21|19|3|2|0|0.04|fat|400|1|540
coconut cream||230|2.3|24|21|3.3|3|0|0.05|fat|400|1|540
sugar|white sugar,brown sugar,caster sugar,raw sugar|387|0|0|0|100|100|0|0|sweet|0|0.85|730
honey||304|0.3|0|0|82|82|0.2|0|sweet|0|1.42|730
maple syrup|syrup|260|0|0.1|0|67|60|0|0|sweet|0|1.32|365
jam|jelly jam,fruit spread|278|0.4|0.1|0|69|49|1|0|sweet|0|1.3|180
dark chocolate||598|7.8|43|24|46|24|11|0|sweet|0|1|365
chocolate|milk chocolate|535|7.7|30|18|59|52|3.4|0.2|sweet|0|1|365
biscuits|cookies,biscuit|480|6|20|10|68|30|2.5|0.8|sweet|12|1|90
chips|potato chips,crisps|536|6.6|34|3.4|53|0.5|4.4|1.3|sweet|0|1|90
ice cream||207|3.5|11|7|24|21|0.7|0.2|sweet|0|0.55|180
fish sauce||35|5|0|0|3.6|3.6|0|23|sauce|0|1.2|730
soy sauce|soya sauce|53|8|0.6|0.1|5|0.4|0.8|14.5|sauce|0|1.2|365
tomato sauce|ketchup,tomato ketchup|101|1.2|0.1|0|27|22|0.3|2.3|sauce|0|1.15|180
mayonnaise|mayo|680|1|75|11|0.6|0.6|0|1.6|sauce|0|0.95|90
pesto||450|5|45|7|5|3|2|2.4|sauce|0|1|14
curry paste|red curry paste,green curry paste|150|3|9|1|14|7|4|5|sauce|0|1.1|60
mustard|dijon mustard,wholegrain mustard|66|4|3.3|0.2|5.8|2.9|4|5.6|sauce|0|1.05|180
vinegar|white vinegar,balsamic vinegar,apple cider vinegar|18|0|0|0|0.04|0.04|0|0|sauce|0|1|1000
stock|liquid stock,chicken stock,beef stock,vegetable stock,broth|5|0.5|0.2|0|0.5|0.3|0|0.8|sauce|0|1|365
stock cube|stock cubes,bouillon cube,stock powder,bouillon,chicken stock cube,beef stock cube,vegetable stock cube,chicken stock powder,beef stock powder,vegetable stock powder,chicken stock cubes,beef stock cubes,vegetable stock cubes|243|9|17|8|15|5|1|47|sauce|10|0.6|365
salt|sea salt,table salt|0|0|0|0|0|0|0|100|other|0|1.2|1000
black pepper|pepper,ground pepper,ground black pepper|251|10|3.3|1.4|64|0.6|25|0.05|other|0|0.5|730
spices|curry powder,paprika,smoked paprika,cumin,ground cumin,chilli powder,chili powder,chilli flakes,cinnamon,mixed herbs,dried herbs,oregano,dried oregano,turmeric,garam masala,thyme,dried thyme,mixed spice|300|12|10|1.5|50|3|30|0.1|other|0|0.5|730
baking powder|baking soda|53|0|0|0|28|0|0.2|27|other|0|0.9|730
coffee|ground coffee,instant coffee,coffee beans|2|0.1|0|0|0|0|0|0|drink|0|0.4|365
tea|tea bags,teabags|1|0|0|0|0.3|0|0|0|drink|2|0.4|730
orange juice|juice,apple juice|45|0.7|0.2|0|10|8.4|0.2|0|drink|0|1.04|10
water||0|0|0|0|0|0|0|0|other|0|1|10000
`;

  const FIELDS = ['kcal', 'protein', 'fat', 'satfat', 'carbs', 'sugar', 'fibre', 'salt'];
  const NUTRIENTS = {
    kcal: { name: 'Energy', unit: 'kcal' },
    protein: { name: 'Protein', unit: 'g' },
    fat: { name: 'Fat', unit: 'g' },
    satfat: { name: 'Saturated fat', unit: 'g' },
    carbs: { name: 'Carbohydrate', unit: 'g' },
    sugar: { name: 'Sugars', unit: 'g' },
    fibre: { name: 'Fibre', unit: 'g' },
    salt: { name: 'Salt', unit: 'g' },
  };
  const GROUPS = {
    veg: 'Vegetables', fruit: 'Fruit', grain: 'Grains and bread', legume: 'Beans, lentils, tofu', nut: 'Nuts and seeds',
    meat: 'Meat', fish: 'Fish', egg: 'Eggs', dairy: 'Dairy and plant milks', fat: 'Oils and fats', sweet: 'Sweets and snacks', sauce: 'Sauces and stock',
    drink: 'Drinks', other: 'Herbs, spices, other',
  };

  const FOODS = [];
  const BY_ID = {};
  RAW.trim().split('\n').forEach((line) => {
    const p = line.split('|');
    // Lines may carry one empty extra column; read from the right.
    const tail = p.slice(-12);
    const name = p[0].trim();
    const aliases = p.slice(1, p.length - 12).join(',').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
    const f = { id: slug(name), name, aliases, per100: {}, group: tail[8], each: Number(tail[9]) || 0, density: Number(tail[10]) || 1, keepDays: Number(tail[11]) || 7 };
    FIELDS.forEach((k, i) => (f.per100[k] = Number(tail[i])));
    FOODS.push(f);
    BY_ID[f.id] = f;
  });

  function slug(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  }
  function norm(s) {
    return ' ' + String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim() + ' ';
  }
  // Every searchable phrase, longest first so "red pepper" beats "pepper".
  const PHRASES = [];
  FOODS.forEach((f) => [f.name.toLowerCase()].concat(f.aliases).forEach((a) => PHRASES.push({ p: norm(a), id: f.id })));
  PHRASES.sort((a, b) => b.p.length - a.p.length);

  function plural(w) {
    return w.replace(/(\w+?)(ies|oes|es|s) /g, (m, root, end) => (end === 'ies' ? root + 'y ' : end === 'oes' ? root + 'o ' : root + (end === 'es' ? 'e' : '') + ' '));
  }
  /** Best built-in match for a typed ingredient name, or null. */
  function match(name) {
    const n = norm(name);
    if (n.trim() === '') return null;
    for (const ph of PHRASES) if (n.indexOf(ph.p) >= 0) return BY_ID[ph.id];
    const sing = plural(n);
    for (const ph of PHRASES) if (sing.indexOf(ph.p) >= 0) return BY_ID[ph.id];
    return null;
  }

  // ---------- units ----------
  const UNITS = {
    g: { kind: 'g', f: 1 }, gram: { kind: 'g', f: 1 }, grams: { kind: 'g', f: 1 }, gr: { kind: 'g', f: 1 },
    kg: { kind: 'g', f: 1000 }, kilo: { kind: 'g', f: 1000 }, kilos: { kind: 'g', f: 1000 }, kgs: { kind: 'g', f: 1000 },
    mg: { kind: 'g', f: 0.001 }, oz: { kind: 'g', f: 28.35 }, lb: { kind: 'g', f: 453.6 }, lbs: { kind: 'g', f: 453.6 },
    ml: { kind: 'ml', f: 1 }, millilitre: { kind: 'ml', f: 1 }, milliliter: { kind: 'ml', f: 1 }, cl: { kind: 'ml', f: 10 }, dl: { kind: 'ml', f: 100 },
    l: { kind: 'ml', f: 1000 }, litre: { kind: 'ml', f: 1000 }, litres: { kind: 'ml', f: 1000 }, liter: { kind: 'ml', f: 1000 }, liters: { kind: 'ml', f: 1000 }, ltr: { kind: 'ml', f: 1000 },
    tsp: { kind: 'ml', f: 5 }, teaspoon: { kind: 'ml', f: 5 }, teaspoons: { kind: 'ml', f: 5 },
    tbsp: { kind: 'ml', f: 15 }, tablespoon: { kind: 'ml', f: 15 }, tablespoons: { kind: 'ml', f: 15 }, tbs: { kind: 'ml', f: 15 },
    cup: { kind: 'ml', f: 250 }, cups: { kind: 'ml', f: 250 }, dash: { kind: 'ml', f: 1 }, splash: { kind: 'ml', f: 10 },
    pinch: { kind: 'g', f: 0.4 }, handful: { kind: 'g', f: 30 }, handfuls: { kind: 'g', f: 30 }, bunch: { kind: 'g', f: 100 },
    pcs: { kind: 'pcs', f: 1 }, pc: { kind: 'pcs', f: 1 }, piece: { kind: 'pcs', f: 1 }, pieces: { kind: 'pcs', f: 1 }, x: { kind: 'pcs', f: 1 },
    clove: { kind: 'g', f: 5 }, cloves: { kind: 'g', f: 5 }, slice: { kind: 'pcs', f: 1 }, slices: { kind: 'pcs', f: 1 },
    rasher: { kind: 'pcs', f: 1 }, rashers: { kind: 'pcs', f: 1 }, fillet: { kind: 'pcs', f: 1 }, fillets: { kind: 'pcs', f: 1 },
    stick: { kind: 'pcs', f: 1 }, sticks: { kind: 'pcs', f: 1 }, head: { kind: 'pcs', f: 1 }, heads: { kind: 'pcs', f: 1 },
    can: { kind: 'can', f: 1 }, cans: { kind: 'can', f: 1 }, tin: { kind: 'can', f: 1 }, tins: { kind: 'can', f: 1 },
    pack: { kind: 'pack', f: 1 }, packs: { kind: 'pack', f: 1 }, packet: { kind: 'pack', f: 1 }, packets: { kind: 'pack', f: 1 }, bag: { kind: 'pack', f: 1 }, bags: { kind: 'pack', f: 1 },
    jar: { kind: 'pack', f: 1 }, jars: { kind: 'pack', f: 1 }, bottle: { kind: 'pack', f: 1 }, bottles: { kind: 'pack', f: 1 }, block: { kind: 'pack', f: 1 }, tub: { kind: 'pack', f: 1 },
  };
  const PACK_UNITS = ['g', 'kg', 'ml', 'l', 'pcs'];

  /**
   * Grams for an amount of an ingredient. info = { each, density, packG }
   * (each = grams per piece, density = g per ml, packG = grams per pack).
   * Returns null when it can't tell (e.g. pieces of something with no weight).
   */
  function toGrams(qty, unit, info) {
    const q = Number(qty);
    if (!isFinite(q)) return null;
    const u = UNITS[String(unit || '').toLowerCase()] || (unit ? null : { kind: 'pcs', f: 1 });
    if (!u) return null;
    const each = Number(info.each) || 0;
    const dens = Number(info.density) || 1;
    if (u.kind === 'g') return q * u.f;
    if (u.kind === 'ml') return q * u.f * dens;
    if (u.kind === 'pcs') return each ? q * each : null;
    if (u.kind === 'can') return q * (each >= 150 ? each : 400);
    if (u.kind === 'pack') return info.packG ? q * info.packG : null;
    return null;
  }

  // ---------- parsing "200 g chicken thigh, diced" ----------
  const FRACTIONS = { '½': 0.5, '¼': 0.25, '¾': 0.75, '⅓': 1 / 3, '⅔': 2 / 3, '⅛': 0.125 };
  function parseNumber(s) {
    s = s.trim();
    let m = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
    if (m) return Number(m[1]) + Number(m[2]) / Number(m[3]);
    m = s.match(/^(\d+)\/(\d+)$/);
    if (m) return Number(m[1]) / Number(m[2]);
    m = s.match(/^(\d*)([½¼¾⅓⅔⅛])$/);
    if (m) return (Number(m[1]) || 0) + FRACTIONS[m[2]];
    const n = Number(s.replace(',', '.'));
    return isFinite(n) ? n : null;
  }
  /** One line of a recipe -> { qty, unit, name, note, raw } (qty null if none given). */
  function parseLine(raw) {
    let s = String(raw || '').replace(/^[\s\-*•·]+/, '').trim();
    if (!s) return null;
    let note = '';
    const paren = s.match(/\(([^)]*)\)/);
    if (paren) {
      note = paren[1].trim();
      s = s.replace(paren[0], ' ').trim();
    }
    const comma = s.indexOf(',');
    if (comma > 0) {
      note = (note ? note + ', ' : '') + s.slice(comma + 1).trim();
      s = s.slice(0, comma).trim();
    }
    let qty = null;
    let unit = '';
    const num = s.match(/^(\d+\s+\d+\/\d+|\d+\/\d+|\d*[½¼¾⅓⅔⅛]|\d+(?:[.,]\d+)?)(?:\s*(?:-|–|to)\s*(\d+(?:[.,]\d+)?))?\s*/);
    if (num) {
      qty = parseNumber(num[1]);
      if (num[2]) qty = (qty + parseNumber(num[2])) / 2; // "2-3 carrots" -> 2.5
      s = s.slice(num[0].length);
    } else if (/^(a|an|one)\s+/i.test(s)) {
      qty = 1;
      s = s.replace(/^(a|an|one)\s+/i, '');
    }
    const um = s.match(/^([a-zA-Z]+)\.?\s+(?:of\s+)?/);
    if (um && UNITS[um[1].toLowerCase()] && s.slice(um[0].length).trim()) {
      unit = um[1].toLowerCase();
      s = s.slice(um[0].length);
    } else {
      // "400g" written together
      const glued = s.match(/^(g|kg|ml|l)\b\s*/i);
      if (glued && num) {
        unit = glued[1].toLowerCase();
        s = s.slice(glued[0].length);
      }
    }
    if (/^(pinch|dash|splash|handful) of /i.test(raw.trim()) && qty == null) {
      const w = raw.trim().split(/\s+/)[0].toLowerCase();
      qty = 1;
      unit = w;
      s = raw.trim().replace(/^\w+ of /i, '');
    }
    if (/to taste|optional/i.test(note) && qty == null) qty = 0;
    const name = s.replace(/^of\s+/i, '').replace(/\s+/g, ' ').trim();
    return { qty, unit, name, note, raw: String(raw).trim() };
  }

  // ---------- daily reference intakes (adult) ----------
  // Upper limits (satfat, sugar, salt) and lower goals (protein, fibre, veg).
  const DAILY = { protein: 50, fibre: 30, satfat: 20, sugar: 90, salt: 6, vegG: 400 };
  const PORTION_G = 80; // one portion of veg or fruit

  // ---------- healthier and usually cheaper swaps ----------
  // from built-in id -> suggestion. Only shown for ingredients you use.
  const SWAPS = {
    // Meat and fish: plant-based options instead.
    'beef-mince': { to: 'Lentils or soy mince', why: 'Red lentils or soy mince work in bolognese, chilli and cottage pie; lentils cost far less per kg and add fibre.' },
    'lean-beef-mince': { to: 'Lentils or soy mince', why: 'Same protein, more fibre, usually cheaper.' },
    'pork-mince': { to: 'Soy mince or chopped mushrooms and walnuts', why: 'Good in dumplings, sauces and larb.' },
    'beef-steak': { to: 'Tempeh, seitan or big mushrooms', why: 'Firm, savoury and good on the grill or in stews.' },
    'pork-chops': { to: 'Tempeh or firm tofu steaks', why: 'Marinate and pan-fry; plenty of protein.' },
    lamb: { to: 'Chickpeas, lentils or soy mince', why: 'Great in curries, tagines and shepherd’s pie.' },
    'chicken-breast': { to: 'Firm tofu or chickpeas', why: 'Tofu is usually cheaper per kg of protein; press it and bake or fry.' },
    'chicken-thigh': { to: 'Firm tofu, tempeh or chickpeas', why: 'Holds up in curries and stir-fries.' },
    'whole-chicken': { to: 'Roast cauliflower or a tofu traybake', why: 'A cheap centrepiece that feeds a few people.' },
    sausages: { to: 'Bean or lentil sausages, or beans', why: 'Meat sausages are high in salt and saturated fat.' },
    bacon: { to: 'Smoked paprika or smoked tofu', why: 'Gives the smoky taste with far less salt.' },
    ham: { to: 'Hummus, smoked tofu or bean spread', why: 'Good in sandwiches, with fibre instead of salt.' },
    'canned-tuna': { to: 'Mashed chickpeas', why: 'Chickpea “tuna” with a little mayo and seaweed flakes; cheap and keeps.' },
    'canned-salmon': { to: 'Mashed chickpeas or white beans', why: 'Cheap, keeps, and adds fibre. Walnuts and chia give plant omega-3.' },
    salmon: { to: 'Tofu, tempeh or edamame', why: 'Walnuts, chia and flax seeds give plant omega-3.' },
    'white-fish': { to: 'Firm tofu or battered banana blossom', why: 'Mild and flaky in tacos, curries or “fish” and chips.' },
    'frozen-fish': { to: 'Frozen tofu or edamame', why: 'Keeps for months, plenty of protein.' },
    sardines: { to: 'White beans with chia or walnuts', why: 'Protein plus plant omega-3, and keeps.' },
    'fish-sauce': { to: 'Soy sauce with a little seaweed', why: 'Same savoury depth in dressings and stir-fries.' },
    rice: { to: 'Brown rice, or half and half', why: 'More fibre for about the same price. Cook them together if you mix.' },
    pasta: { to: 'Wholemeal pasta', why: 'More than twice the fibre; often only a little dearer.' },
    bread: { to: 'Wholemeal or grain bread', why: 'More fibre and protein per slice.' },
    cream: { to: 'Soy yoghurt or cashew cream', why: 'Much less saturated fat. Stir yoghurt in off the heat so it does not split.' },
    'sour-cream': { to: 'Soy yoghurt', why: 'Less saturated fat.' },
    butter: { to: 'Olive or canola oil for cooking', why: 'Less saturated fat; canola oil is usually cheaper.' },
    'coconut-cream': { to: 'Lite coconut milk, or half with soy yoghurt', why: 'Coconut cream is very high in saturated fat.' },
    'coconut-milk': { to: 'Lite coconut milk', why: 'Same taste, around half the saturated fat.' },
    spinach: { to: 'Frozen spinach', why: 'Usually cheaper per kg, keeps for months, no waste.' },
    blueberries: { to: 'Frozen berries', why: 'Often half the price per kg and just as nutritious.' },
    strawberries: { to: 'Frozen berries out of season', why: 'Cheaper and no waste.' },
    'green-beans': { to: 'Frozen beans or peas', why: 'Cheaper out of season and keeps.' },
    'stock-cube': { to: 'Low-salt stock, or half a cube', why: 'One cube can be a third of a day’s salt.' },
    'soy-sauce': { to: 'Reduced-salt soy sauce', why: 'About 40% less salt.' },
    cheese: { to: 'Less, but stronger cheese', why: 'A small amount of tasty or parmesan gives the same flavour with less saturated fat.' },
    chips: { to: 'Popcorn or nuts', why: 'Plain popcorn is cheap and has fibre; nuts have protein.' },
    biscuits: { to: 'Fruit, or oat-based snacks', why: 'Less sugar and saturated fat.' },
    'orange-juice': { to: 'Whole fruit', why: 'Whole fruit keeps the fibre and fills you up for less.' },
    sugar: { to: 'Less sugar, or grated apple or banana', why: 'Most recipes work with a third less.' },
  };

  const SHOP_HINTS = {
    NZ: ['Pak’nSave', 'Woolworths', 'New World', 'FreshChoice', 'Fruit and vege shop', 'Bin Inn'],
    AU: ['Aldi', 'Coles', 'Woolworths', 'IGA', 'Costco', 'Fruit and veg shop'],
    GB: ['Aldi', 'Lidl', 'Tesco', 'Sainsbury’s', 'Asda', 'Morrisons'],
    IE: ['Aldi', 'Lidl', 'Tesco', 'Dunnes', 'SuperValu'],
    US: ['Aldi', 'Walmart', 'Costco', 'Trader Joe’s', 'Kroger'],
    CA: ['No Frills', 'Walmart', 'Costco', 'Loblaws'],
    DE: ['Aldi', 'Lidl', 'Rewe', 'Edeka', 'Kaufland'],
    FR: ['Lidl', 'Aldi', 'Leclerc', 'Carrefour', 'Intermarché'],
  };
  const CURRENCY = { GB: '£', IE: '€', DE: '€', FR: '€', NL: '€', ES: '€', IT: '€', PT: '€', BE: '€', AT: '€', FI: '€', GR: '€', JP: '¥', CN: '¥', IN: '₹', CH: 'CHF ', SE: 'kr ', NO: 'kr ', DK: 'kr ', ZA: 'R ', BR: 'R$' };

  window.FoodData = { FOODS, BY_ID, FIELDS, NUTRIENTS, GROUPS, UNITS, PACK_UNITS, DAILY, PORTION_G, SWAPS, SHOP_HINTS, CURRENCY, match, parseLine, parseNumber, toGrams, slug };
})();
