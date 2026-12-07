CREATE TABLE manager_market_categories (
    id text PRIMARY KEY CHECK (char_length(id) BETWEEN 1 AND 100),
    name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
    merged_into text REFERENCES manager_market_categories(id),
    deleted boolean NOT NULL DEFAULT false,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now(),
    CHECK (merged_into IS NULL OR (merged_into <> id AND NOT deleted))
);
CREATE UNIQUE INDEX manager_market_categories_active_names
    ON manager_market_categories (lower(name)) WHERE merged_into IS NULL AND NOT deleted;
CREATE INDEX manager_market_categories_merged_into ON manager_market_categories (merged_into);
CREATE TRIGGER manager_market_categories_updated
    BEFORE UPDATE ON manager_market_categories
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

INSERT INTO manager_market_categories (id, name) VALUES
    ('chats_and_messengers', 'Чаты и мессенджеры'),
    ('telephony', 'Телефония'),
    ('email_and_sms', 'Email и SMS рассылки'),
    ('invoices', 'Счета и эквайринги'),
    ('analytics', 'Аналитика'),
    ('documents', 'Работа с документами'),
    ('retail', 'Розница'),
    ('bots', 'Автоматизация и боты'),
    ('tasks', 'Управление задачами'),
    ('access_control', 'Разграничение доступа'),
    ('interface_and_usability', 'Интерфейс и юзабилити'),
    ('industry_integrations', 'Отраслевые интеграции'),
    ('website_integrations', 'Интеграция с веб-сайтом'),
    ('useful_services', 'Полезные сервисы'),
    ('duplicates', 'Дубли'),
    ('amma', 'Амма и агенты');

CREATE FUNCTION register_manager_market_category(category_code text) RETURNS void
    LANGUAGE plpgsql AS $$
BEGIN
    IF category_code IS NULL OR EXISTS (SELECT 1 FROM manager_market_categories WHERE id = category_code) THEN
        RETURN;
    END IF;
    INSERT INTO manager_market_categories (id, name, merged_into)
    VALUES (
        category_code,
        category_code,
        (SELECT id FROM manager_market_categories
         WHERE lower(name) = lower(category_code) AND merged_into IS NULL AND NOT deleted)
    );
END
$$;

SELECT register_manager_market_category(category)
    FROM (SELECT DISTINCT category FROM manager_market_widgets WHERE category IS NOT NULL ORDER BY category) AS existing;

CREATE FUNCTION register_manager_market_widget_category() RETURNS trigger
    LANGUAGE plpgsql AS $$
BEGIN
    PERFORM register_manager_market_category(NEW.category);
    RETURN NEW;
END
$$;

CREATE TRIGGER manager_market_widget_category
    AFTER INSERT OR UPDATE OF category ON manager_market_widgets
    FOR EACH ROW EXECUTE FUNCTION register_manager_market_widget_category();

CREATE TABLE manager_market_category_assignments (
    id text PRIMARY KEY REFERENCES manager_market_widgets(code),
    category_id text REFERENCES manager_market_categories(id),
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX manager_market_category_assignments_category ON manager_market_category_assignments (category_id);
CREATE TRIGGER manager_market_category_assignments_updated
    BEFORE UPDATE ON manager_market_category_assignments
    FOR EACH ROW EXECUTE FUNCTION set_updated_at();

CREATE OR REPLACE VIEW manager_market_effective_widgets AS
SELECT w.code,w.name,canonical.id AS category,
    CASE WHEN NOT s.enabled THEN w.mark WHEN own.code IS NOT NULL THEN 'ours'
         ELSE COALESCE(p.mark,'unknown') END AS mark,
    s.enabled AND COALESCE(p.in_portrait,false) AS in_portrait,
    COALESCE(p.version,1) AS version
FROM manager_market_widgets w
CROSS JOIN manager_market_preferences_state s
LEFT JOIN manager_market_owned_codes own USING(code)
LEFT JOIN manager_market_preferences p USING(code)
LEFT JOIN manager_market_category_assignments assignment ON assignment.id=w.code
LEFT JOIN manager_market_categories category ON category.id=
    CASE WHEN assignment.id IS NOT NULL THEN assignment.category_id ELSE w.category END
LEFT JOIN manager_market_categories canonical ON canonical.id=COALESCE(category.merged_into,category.id)
    AND NOT canonical.deleted;
