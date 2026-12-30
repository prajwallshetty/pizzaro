import { z } from 'zod'

const stars = z.number().int().min(1).max(5)
export const feedbackSchema = z.object({
  overall: stars,
  food: stars.nullable(),
  service: stars.nullable(),
  comment: z.string().trim().max(500),
})
export type FeedbackInput = z.infer<typeof feedbackSchema>
export const STARS = ['', 'Bad', 'Not good', 'Okay', 'Good', 'Excellent']
