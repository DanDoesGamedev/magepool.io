// Lessons are rows in data/tutorial.json: a small table set-up, a hand, and a goal for one shot.
import { newMatch } from './rules.js';

/** The table for a lesson. Balls the lesson doesn't place count as already potted. */
export function lessonMatch(data, lesson) {
  const m = newMatch(data, { seed: 1, decks: [data.decks[0].id, data.decks[0].id] });
  m.shooter = lesson.shooter;
  m.players[0].hand = lesson.hand.slice();
  m.players[1].hand = lesson.foe?.cast ? [lesson.foe.cast.spell] : [];
  m.balls = m.balls.map((b, i) => {
    const at = i === 0 ? lesson.cue : lesson.balls[i];
    return at ? { ...b, x: at[0], y: at[1] } : { ...b, potted: true };
  });
  return m;
}

export function lessonPassed(lesson, result) {
  const potted = id => result.potted.some(p => p.id === id);
  return 'pot' in lesson.goal ? potted(lesson.goal.pot) : !potted(lesson.goal.keep);
}
