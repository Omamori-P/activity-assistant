import { getDb } from "@/server/db";

export function invalidateActivityReviews(activityId: string): void {
  getDb().prepare("UPDATE red_team_reviews SET valid = 0 WHERE activity_id = ?").run(activityId);
}
