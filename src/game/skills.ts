import { CreatureKind } from './types';

interface Skill {
  name: string;
  icon: string;
  mana: number;
  cooldown: number;
  description: string;
}

export const SKILLS: Partial<Record<CreatureKind, Skill>> = {
  [CreatureKind.Scrabbler]: {
    name: 'Prospect', icon: 'sight', mana: 8, cooldown: 18,
    description: 'Reveal the nearest hidden gold or gem seam within 7 tiles, or 10 while Haste is active.',
  },
  [CreatureKind.Rattlekin]: {
    name: 'War cry', icon: 'rally', mana: 12, cooldown: 24,
    description: 'Clear slows and raise attack damage by 25% for 8s on allies within 3 tiles.',
  },
  [CreatureKind.Gravemage]: {
    name: 'Soul draw', icon: 'mana', mana: 0, cooldown: 30,
    description: 'Trade 12 HP for 18 mana. Costs 8 HP inside a claimed Library.',
  },
  [CreatureKind.Emberling]: {
    name: 'Flare', icon: 'lightning', mana: 16, cooldown: 20,
    description: 'Burn visible raiders within 2.5 tiles for 24 damage each, or 32 if slowed.',
  },
  [CreatureKind.Ironhide]: {
    name: 'Bulwark', icon: 'guard', mana: 18, cooldown: 28,
    description: 'Break stuns and reduce damage taken by 40% for 6s on allies within 3 tiles.',
  },
  [CreatureKind.Skitterwing]: {
    name: 'Sonic burst', icon: 'sight', mana: 14, cooldown: 22,
    description: 'Stun visible raiders within 3 tiles for 1.5 seconds. Longer stuns are preserved.',
  },
  [CreatureKind.Thornwitch]: {
    name: 'Briar snare', icon: 'rally', mana: 12, cooldown: 20,
    description: 'Slow visible raiders within 4 tiles by 45% for 5 seconds. Follow with Flare for bonus damage.',
  },
  [CreatureKind.Bonewretch]: {
    name: 'Bone graft', icon: 'heal', mana: 0, cooldown: 26,
    description: 'Give 10 HP to restore up to 32 HP to the most injured visible ally by health percentage within 3 tiles.',
  },
  [CreatureKind.Nightleech]: {
    name: 'Blood siphon', icon: 'mana', mana: 15, cooldown: 24,
    description: 'Strike the nearest visible raider within 3 tiles for 26 damage. Heal by the HP drained after wards.',
  },
  [CreatureKind.Forgebrute]: {
    name: 'Field weld', icon: 'door', mana: 10, cooldown: 22,
    description: 'Restore up to 70 integrity to the weakest visible closed door within 4 tiles. No kit required.',
  },
};
