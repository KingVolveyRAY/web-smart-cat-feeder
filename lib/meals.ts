export const MAX_MEAL_G = 5000;
export const MEAL_HISTORY_LIMIT = 30;
export const LOW_APPETITE_PERCENT = 50;
export const GOOD_APPETITE_PERCENT = 70;

export type MealDraft = {
  id: string;
  portionG: number;
  catSeen: boolean;
};

export type MealInput = MealDraft & { leftoverG: number };
export type Meal = MealInput & { at: string };

export function assessMeal({ portionG, leftoverG }: MealInput) {
  const eatenG = portionG - leftoverG;
  const percent = eatenG / portionG * 100;
  const level = percent < LOW_APPETITE_PERCENT ? "low" : percent < GOOD_APPETITE_PERCENT ? "moderate" : "good";
  return { eatenG, percent, level } as const;
}
