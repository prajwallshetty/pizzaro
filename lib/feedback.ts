import { z } from 'zod'

const stars = z.number().int().min(1).max(5)
export const feedbackSchema = z.object({
  overall: stars,
  food: stars.nullable(),
  service: stars.nullable(),
  comment: z.string().trim().max(500),
  // Both only if the visitor wants to be called back.
  name: z.string().trim().max(60).default(''),
  mobile: z.string().trim().regex(/^(\+?[\d ]{10,16})?$/, 'Check the mobile number').default(''),
})
export type FeedbackInput = z.input<typeof feedbackSchema>
export const STARS = ['', 'Bad', 'Not good', 'Okay', 'Good', 'Excellent']
