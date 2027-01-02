import { CreatureKind } from './types';

export type SkillRole = 'work' | 'aid' | 'combat';
interface Skill {
  role: SkillRole;
  name: string;
  icon: string;
  mana: number;
  cooldown: number;
  description: string;
}

export const SKILLS: Partial<Record<CreatureKind, Skill>> = {
  [CreatureKind.Scrabbler]: {
    name: 'Prospect', role: 'work', icon: 'sight', mana: 8, cooldown: 18,
    description: 'Reveal a seam within 7 tiles. With Haste, find up to two separate seams within 10.',
  },
  [CreatureKind.Rattlekin]: {
    name: 'War cry', role: 'aid', icon: 'rally', mana: 12, cooldown: 24,
    description: 'Allies within 3 tiles gain +25% attack for 8s. Slowed allies break free and sprint for 4s.',
  },
  [CreatureKind.Gravemage]: {
    name: 'Soul draw', role: 'work', icon: 'mana', mana: 0, cooldown: 30,
    description: 'Gain 18 mana for 12 HP. In a Library pay 8 HP and add up to 5s of faster research.',
  },
  [CreatureKind.Emberling]: {
    name: 'Flare', role: 'combat', icon: 'lightning', mana: 16, cooldown: 20,
    description: 'Burn visible raiders within 2.5 tiles for 24 damage each, or 32 if slowed or stunned.',
  },
  [CreatureKind.Ironhide]: {
    name: 'Bulwark', role: 'aid', icon: 'guard', mana: 18, cooldown: 28,
    description: 'Allies within 3 tiles take 40% less damage for 6s. Stunned allies break free and get 8s.',
  },
  [CreatureKind.Skitterwing]: {
    name: 'Sonic burst', role: 'combat', icon: 'sight', mana: 14, cooldown: 22,
    description: 'Stun visible raiders within 3 tiles for 1.5s, or 2.25s for archers.',
  },
  [CreatureKind.Thornwitch]: {
    name: 'Briar snare', role: 'combat', icon: 'rally', mana: 12, cooldown: 20,
    description: 'Slow visible raiders within 4 tiles by 45% for 5s, or 8s if carrying gold.',
  },
  [CreatureKind.Bonewretch]: {
    name: 'Bone graft', role: 'aid', icon: 'heal', mana: 0, cooldown: 26,
    description: 'Spend 10 HP to heal the weakest ally in 3 tiles by up to 32. At 25% HP or less they get 4s of guard.',
  },
  [CreatureKind.Nightleech]: {
    name: 'Blood siphon', role: 'combat', icon: 'mana', mana: 15, cooldown: 24,
    description: 'Drain up to 26 HP from the closest raider in 3 tiles. Excess heals the nearest wounded ally in 3 tiles.',
  },
  [CreatureKind.Forgebrute]: {
    name: 'Field weld', role: 'work', icon: 'door', mana: 10, cooldown: 22,
    description: 'Split 70 repair points between up to two closed doors within 4 tiles, weakest first.',
  },
};

// Both choices use the creature's existing, saved skill timer.
export const TACTICS: Partial<Record<CreatureKind, Omit<Skill, 'cooldown'>>> = {
  [CreatureKind.Rattlekin]: {
    name: 'Second wind', role: 'aid', icon: 'heal', mana: 9,
    description: 'Within 3 tiles, up to 3 awake minions with 40+ fatigue lose 40 fatigue and gain 10 mood. Most tired first.',
  },
  [CreatureKind.Ironhide]: {
    name: 'Shield bash', role: 'combat', icon: 'guard', mana: 12,
    description: 'Stun the closest raider within 1.75 tiles for 2.5s and deal 16 damage.',
  },
  [CreatureKind.Emberling]: {
    name: 'Cinder lance', role: 'combat', icon: 'lightning', mana: 15,
    description: 'Hit one raider within 4.5 tiles for 42 damage. Most gold first, then closest.',
  },
  [CreatureKind.Thornwitch]: {
    name: 'Wild bloom', role: 'aid', icon: 'heal', mana: 14,
    description: 'Restore up to 22 HP and clear slow on the ally with the lowest health percentage within 4 tiles.',
  },
  [CreatureKind.Skitterwing]: {
    name: 'Wind rush', role: 'aid', icon: 'sight', mana: 10,
    description: 'Hasten movement and work for 5s on allies within 3 tiles, including workers.',
  },
  [CreatureKind.Scrabbler]: {
    name: 'Quick cut', role: 'work', icon: 'dig', mana: 6,
    description: 'Instantly open one adjacent earth tile marked for digging. Leaves ore intact.',
  },
  [CreatureKind.Forgebrute]: {
    name: 'Spark chain', role: 'work', icon: 'lightning', mana: 14,
    description: 'Reset and arm snares on the two closest uncharged spike traps within 4 tiles.',
  },
  [CreatureKind.Gravemage]: {
    name: 'Rewind', role: 'aid', icon: 'mana', mana: 16,
    description: 'Cut 6s from up to three ally cooldowns in 4 tiles. Longest first. Excludes Gravemages.',
  },
  [CreatureKind.Bonewretch]: {
    name: 'Grave call', role: 'aid', icon: 'heal', mana: 15,
    description: 'Advance two resurrections in 4 tiles by 4 points out of 8. Requires a Graveyard.',
  },
  [CreatureKind.Nightleech]: {
    name: 'Cutpurse', role: 'combat', icon: 'gold', mana: 11,
    description: 'Bank up to 25 stolen gold from the richest raider within 4 tiles. Requires vault space.',
  },
};
