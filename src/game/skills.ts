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
    description: 'Reveal the nearest hidden gold or gem seam within 7 tiles.',
  },
  [CreatureKind.Rattlekin]: {
    name: 'War cry', icon: 'rally', mana: 12, cooldown: 24,
    description: 'You and nearby allies deal 25% more attack damage for 8s. Range 3 tiles.',
  },
  [CreatureKind.Gravemage]: {
    name: 'Soul draw', icon: 'mana', mana: 0, cooldown: 30,
    description: 'Trade 12 HP for 18 mana. Requires room for all 18 mana and at least 13 HP.',
  },
  [CreatureKind.Emberling]: {
    name: 'Flare', icon: 'lightning', mana: 16, cooldown: 20,
    description: 'Burn visible raiders within 2.5 tiles for 24 damage each. Allies are safe.',
  },
  [CreatureKind.Ironhide]: {
    name: 'Bulwark', icon: 'guard', mana: 18, cooldown: 28,
    description: 'You and allies within 3 tiles take 40% less damage for 6s.',
  },
};
