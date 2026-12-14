/**
 * WhatsApp's commerce policy does not allow selling medicines, whether
 * prescription or over the counter. Products marked as a medicine
 * (menu_items.is_medicine) are never offered in the chat; migration 080
 * makes that a database rule.
 *
 * looksLikeMedicine is only a prompt for the person typing: it suggests
 * marking a product, it never blocks one, because names like "Vitamin C
 * gummies" or "Hand cream" are fine to sell.
 */

const DOSE = /\b\d+(?:[.,]\d+)?\s?(?:mg|mcg|µg|iu|ml\/\d|g\/\d)\b/i
const FORMS = /\b(?:tablets?|tabs?|capsules?|caps|syrup|suspension|injection|injectable|ampoules?|inhaler|suppositor(?:y|ies)|eye drops|ear drops|lozenges?|antibiotics?|dewormer)\b/i
const NAMES = new RegExp(
  '\\b(?:' +
    [
      'paracetamol', 'acetaminophen', 'ibuprofen', 'aspirin', 'diclofenac', 'naproxen', 'tramadol', 'codeine',
      'amoxicillin', 'amoxiclav', 'augmentin', 'ampicillin', 'azithromycin', 'ciprofloxacin', 'doxycycline', 'metronidazole', 'flagyl',
      'artemether', 'lumefantrine', 'coartem', 'artesunate', 'chloroquine', 'quinine', 'fansidar',
      'metformin', 'insulin', 'glibenclamide', 'amlodipine', 'lisinopril', 'losartan', 'nifedipine', 'atenolol',
      'omeprazole', 'ranitidine', 'loratadine', 'cetirizine', 'chlorpheniramine', 'prednisolone', 'hydrocortisone',
      'salbutamol', 'albendazole', 'mebendazole', 'fluconazole', 'clotrimazole', 'sildenafil', 'tadalafil',
      'diazepam', 'misoprostol', 'levonorgestrel', 'postinor', 'panadol', 'efferalgan',
    ].join('|') +
    ')\\b',
  'i',
)

export function looksLikeMedicine(...texts: (string | null | undefined)[]): boolean {
  const s = texts.filter(Boolean).join(' ')
  if (!s.trim()) return false
  return DOSE.test(s) || FORMS.test(s) || NAMES.test(s)
}

export const MEDICINE_NOT_OFFERED = "Medicines can't be offered in WhatsApp. Turn off Medicine to offer this product."
