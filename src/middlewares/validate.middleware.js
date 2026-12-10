import { ApiError } from "../utils/ApiError.js";

// Checks req.body against a zod schema. Use it in routes: validate(schema)
export const validate = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body);
  if (!result.success) {
    const details = result.error.issues.map((i) => ({
      field: i.path.join("."),
      message: i.message,
    }));
    return next(ApiError.badRequest("Validation failed", details));
  }
  req.body = result.data;
  next();
};
