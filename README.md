# Backend (Express + MongoDB)

## Folder structure (feature-based)

```
src/
  server.js            -> starts the server (DNS fix + DB connect + listen)
  app.js               -> express app, mounts every module's routes
  config/              -> env.js (all .env values), db.js (MongoDB connect)
  middlewares/         -> auth guard, validation, global error handler
  utils/               -> ApiError, ApiResponse (shared helpers)
  modules/
    auth/              -> everything for login/register lives ONLY here
      auth.routes.js       URL -> controller
      auth.controller.js   reads req, calls service, sends res
      auth.service.js      business logic (hash password, make JWT)
      auth.repository.js   the only file that talks to MongoDB
      auth.model.js        Mongoose schema (User)
      auth.validation.js   zod rules for request body
      auth.dto.js          shape of data sent back (no password)
```

Flow: Route -> Controller -> Service -> Repository -> Model

To add a new feature (e.g. `result`): create `src/modules/result/` with the same
files, then add one line in `app.js`: `app.use("/api/results", resultRoutes);`

## Setup
1. Copy `.env.example` to `.env` and fill in `MONGO_URI` and `JWT_SECRET`.
2. `npm install`
3. `npm run dev`
4. Check: http://localhost:5000/api/health

## Endpoints
- `POST /api/auth/register`  `{ "name", "email", "password" }`
- `POST /api/auth/login`     `{ "email", "password" }` -> returns `token`
- `GET  /api/auth/me`        header `Authorization: Bearer <token>`
