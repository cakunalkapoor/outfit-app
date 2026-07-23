// clothing-vocabulary.js — Candidate labels for local zero-shot classification.
//
// Used by local-detector.js (Fashion-CLIP / vanilla CLIP) when no Anthropic API
// key is configured. CLIP scores the captured image against each label and we
// return the top matches above the confidence threshold.
//
// Each label is also used directly as the shopping search query, so labels
// should read naturally as something a person would type into Amazon/Google
// Shopping (e.g. "denim jacket" — not "DENIM_JACKET" or "outerwear/denim").

const CLOTHING_LABELS = [
  // Tops & shirts
  't-shirt', 'polo shirt', 'button-up shirt', 'dress shirt', 'blouse',
  'tank top', 'crop top', 'turtleneck sweater', 'knit sweater',
  'hoodie', 'sweatshirt', 'cardigan', 'henley shirt',

  // Outerwear
  'blazer', 'suit jacket', 'leather jacket', 'denim jacket',
  'bomber jacket', 'puffer jacket', 'windbreaker', 'raincoat',
  'trench coat', 'parka', 'peacoat', 'vest',

  // Bottoms
  'jeans', 'dress pants', 'chinos', 'khaki trousers',
  'shorts', 'athletic shorts', 'leggings', 'sweatpants',
  'joggers', 'cargo pants',

  // Skirts
  'mini skirt', 'midi skirt', 'maxi skirt', 'pleated skirt', 'denim skirt',

  // Dresses
  'summer dress', 'sundress', 'maxi dress', 'mini dress',
  'cocktail dress', 'evening gown', 'wrap dress', 'bodycon dress',
  'A-line dress',

  // Footwear
  'sneakers', 'running shoes', 'dress shoes', 'loafers',
  'ankle boots', 'knee-high boots', 'combat boots',
  'high heels', 'sandals', 'flip-flops', 'slip-on shoes',
  'oxford shoes', 'ballet flats', 'work boots',

  // Accessories
  'baseball cap', 'beanie hat', 'sun hat', 'fedora hat',
  'sunglasses', 'scarf', 'necktie', 'bow tie',
  'leather belt', 'wristwatch', 'necklace', 'earrings',
  'bracelet', 'handbag', 'backpack', 'tote bag',

  // Suits & formal
  'business suit', 'tuxedo',

  // Athletic & swim
  'sports bra', 'athletic top', 'gym shorts',
  'tracksuit', 'swim trunks', 'bikini', 'one-piece swimsuit',
];

// ------------------------------------------------------------------
// Stage-2 attribute vocabularies for hierarchical detection.
//
// After stage 1 picks a garment category, local-detector.js runs a second CLIP
// pass scoring "<color> <category>" / "<material> <category>" phrases against
// the same image. Because CLIP scores the full phrase, the winning color is the
// one that best matches *that garment* in the image — turning a coarse "denim
// jacket" into "navy denim jacket".
//
// Keep these as words that read naturally in a shopping query when prefixed to a
// garment (e.g. "olive green cargo pants", "burgundy knit sweater").
// ------------------------------------------------------------------
const COLORS = [
  'black', 'white', 'gray', 'navy blue', 'blue', 'light blue',
  'red', 'burgundy', 'pink', 'green', 'olive green', 'yellow',
  'orange', 'purple', 'brown', 'tan', 'beige', 'cream',
  'gold', 'silver',
];

const MATERIALS = [
  'denim', 'leather', 'suede', 'wool', 'cotton', 'linen',
  'knit', 'corduroy', 'silk', 'satin', 'velvet', 'fleece',
];

// Material words that may already appear inside a category label (so we don't
// produce "denim denim jacket"). Lower-cased for substring checks.
const MATERIAL_WORDS = MATERIALS.map((m) => m.toLowerCase());

module.exports = { CLOTHING_LABELS, COLORS, MATERIALS, MATERIAL_WORDS };
