package partners

import (
	"fmt"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"

	"github.com/google/uuid"
)

// Notice is a fresh projection for one partner, never a stored message.
// The event source must verify current account access and TOP eligibility.
type Notice struct {
	PartnerID uuid.UUID
	// PlaceOffers comes from the current wallet. PublicWidget must be a public
	// catalog title, never the user-editable account or installation name.
	PlaceOffers                        []int
	PublicWidget                       string
	Topic                              string
	Facts                              NoticeFacts
	Accessible, OverLimit, EligibleTOP bool
	Deleted                            bool
	Before, After                      int
	Operation                          string
	Deadline                           time.Time
	Trial, Final, Expired              bool
}

type TelegramMessage struct {
	Text, Button, URL string
}

func telegramMessage(base, section, body string) (TelegramMessage, bool) {
	u, err := url.Parse(base)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || (u.Path != "" && u.Path != "/" && u.Path != "/part/") {
		return TelegramMessage{}, false
	}
	if u.Path == "" {
		u.Path = "/"
	}
	u.RawQuery = url.Values{"section": {section}}.Encode()
	return TelegramMessage{Text: body, Button: "Открыть в кабинете", URL: u.String()}, true
}

func (d Delivery) accepts(p Partner, n Notice) bool {
	return d.Chat != 0 && (d.Chat < 0) == d.Group && (!d.Group || p.Pro) &&
		d.partner != uuid.Nil && d.partner == p.ID && n.PartnerID == p.ID && p.Enabled && p.CabinetType != Demo &&
		d.final == n.Final && (!n.Final || (!d.Group && n.Topic == "pro_expiry"))
}

var limitRule = noticeRule{topic: "limit", title: "Подключён новый аккаунт", section: "accounts", mandatory: true}

func (d Delivery) render(p Partner, n Notice) (noticeRule, string, bool) {
	if !d.accepts(p, n) {
		return noticeRule{}, "", false
	}
	if n.OverLimit {
		if n.Accessible || (n.Topic != "referral" && n.Topic != "phone") {
			return noticeRule{}, "", false
		}
		line := "Заняты все 3 места. Подключите PRO, чтобы работать с 15 аккаунтами."
		if p.Pro {
			line = "Свободных мест нет. Проверьте доступные пакеты в кабинете."
			three, five := slices.Contains(n.PlaceOffers, 3), slices.Contains(n.PlaceOffers, 5)
			switch {
			case three && five:
				line = "Свободных мест нет. Добавьте 3 или 5 мест в кабинете."
			case three:
				line = "Свободных мест нет. Добавьте 3 места в кабинете."
			case five:
				line = "Свободных мест нет. Добавьте 5 мест в кабинете."
			case p.CabinetType == TrialPro:
				line = "Свободных мест нет. Докупить места можно после оплаты PRO."
			}
		}
		return limitRule, limitRule.title + "\n" + line, true
	}
	r, ok := notificationRule(n.Topic)
	if !ok || r.section == "" || !p.enabledNotice(r) {
		return noticeRule{}, "", false
	}
	switch n.Topic {
	case "billing":
		title, valid := billingTitle(n.Operation)
		return r, title, valid
	case "pro_expiry":
		if n.Deadline.IsZero() || (!n.Final && (!p.Pro || n.Expired)) {
			return noticeRule{}, "", false
		}
		title := "PRO"
		if n.Trial {
			title = "Пробный PRO"
		}
		switch {
		case n.Expired:
			title += " завершён"
		case n.Final:
			title += " заканчивается сегодня"
		default:
			title += " скоро закончится"
		}
		return r, title + "\nСрок — " + noticeDate(n.Deadline), true
	}
	if !n.Accessible {
		return noticeRule{}, "", false
	}
	f := d.Fields(n.Facts, n.Topic == "referral" && p.Pro)
	lines := []string{r.title}
	add := func(label, value string) {
		if value = noticeField(value); value != "" {
			lines = append(lines, label+" — "+value)
		}
	}
	if accountDomain.MatchString(f.Account) && len(f.Account) <= 253 {
		add("Аккаунт", f.Account)
	}
	if r.section != "accounts" {
		if !privateText.MatchString(n.PublicWidget) {
			add("Виджет", n.PublicWidget)
		}
	}
	switch n.Topic {
	case "referral":
		add("Клиент", f.Client)
		add("Телефон", f.Phone)
	case "expiring", "renewal":
		if n.Deadline.IsZero() {
			return noticeRule{}, "", false
		}
		add("Срок", noticeDate(n.Deadline))
	case "removed":
		lines[0] = "Срок виджета истёк"
		if n.Deleted {
			lines[0] = "Виджет удалён"
		}
	case "seats":
		if n.Before < 0 || n.After < 0 || n.Before == n.After {
			return noticeRule{}, "", false
		}
		add("Было", fmt.Sprint(n.Before))
		add("Стало", fmt.Sprint(n.After))
	case "subscription":
		if p.Pro && n.EligibleTOP {
			lines = append(lines, "Можно выдать партнёрскую подписку TOP.")
		}
	}
	return r, strings.Join(lines, "\n"), true
}

func billingTitle(kind string) (string, bool) {
	switch kind {
	case "credit":
		return "Бонусы начислены", true
	case "debit":
		return "Бонусы списаны", true
	case "invoice":
		return "Счёт выставлен", true
	case "payment":
		return "Оплата получена", true
	default:
		return "", false
	}
}

// Reject free-form client labels and contact-like strings from snapshots.
var accountDomain = regexp.MustCompile(`(?i)^[a-z0-9][a-z0-9-]{0,62}([.][a-z0-9][a-z0-9-]{0,62})*[.][a-z]{2,24}$`)
var privateText = regexp.MustCompile(`[@₽$€
]|://|([0-9][ ()+-]*){7}|[0-9]\s*(?i:руб)`)

func noticeDate(t time.Time) string {
	return t.In(time.FixedZone("МСК", 3*3600)).Format("02.01.2006 15:04 МСК")
}

// Telegram receives plain text with no parse mode. Keep each value on one line.
func noticeField(s string) string {
	clean := strings.Map(func(r rune) rune {
		if unicode.IsControl(r) || unicode.Is(unicode.Cf, r) {
			return ' '
		}
		return r
	}, s)
	runes := []rune(strings.Join(strings.Fields(clean), " "))
	if len(runes) > 160 {
		return string(runes[:159]) + "…"
	}
	return string(runes)
}

// RenderNotice expects the trusted public cabinet base, not an event URL.
func (d Delivery) RenderNotice(base string, p Partner, n Notice) (TelegramMessage, bool) {
	r, body, ok := d.render(p, n)
	if !ok {
		return TelegramMessage{}, false
	}
	return telegramMessage(base, r.section, body)
}

// RenderDigest counts only still eligible events. The final reminder travels
// separately via the personal route, even on the morning of expiration.
func (d Delivery) RenderDigest(base string, p Partner, events []Notice) (TelegramMessage, bool) {
	counts := map[string]int{}
	section := ""
	sectionCounts := map[string]int{}
	for _, n := range events {
		if n.Final {
			continue
		}
		r, _, ok := d.render(p, n)
		if !ok {
			continue
		}
		counts[r.topic]++
		sectionCounts[r.section]++
		if sectionCounts[r.section] > sectionCounts[section] {
			section = r.section
		}
	}
	if len(counts) == 0 {
		return TelegramMessage{}, false
	}
	lines := []string{"События за ночь · 21:00–09:00 МСК"}
	appendCount := func(r noticeRule) {
		if count := counts[r.topic]; count > 0 {
			lines = append(lines, fmt.Sprintf("%s — %d", r.title, count))
		}
	}
	for _, r := range noticeRules {
		appendCount(r)
	}
	appendCount(limitRule)
	return telegramMessage(base, section, strings.Join(lines, "\n"))
}
