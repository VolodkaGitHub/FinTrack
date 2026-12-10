-- Онбординг: майстер першого налаштування показується новому користувачу, доки той його не завершить або пропустить.
ALTER TABLE users ADD COLUMN onboarding_completed BOOLEAN NOT NULL DEFAULT FALSE;

-- наявні користувачі вже налаштували облік, тож майстер їм не потрібен
UPDATE users SET onboarding_completed = TRUE;
