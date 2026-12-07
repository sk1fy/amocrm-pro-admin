ALTER TABLE sessions
    ADD COLUMN manager_mode TEXT,
    ADD CONSTRAINT sessions_manager_mode
        CHECK (manager_mode IS NULL OR
               (audience = 'managers' AND manager_mode IN ('browser', 'remembered')));
