package partners

type noticeRule struct {
	topic, title, section string
	pro, mandatory        bool
}

// Order also defines the order of the morning digest.
var noticeRules = [...]noticeRule{
	{"referral", "Новый клиент по промокоду", "clients", true, false},
	{"phone", "Установка виджета с вашим номером", "widgets", false, false},
	{"expiring", "Заканчивается срок виджета", "widgets", false, false},
	{"removed", "Истечение или удаление виджета", "widgets", false, false},
	{"discovery", "Новый виджет у клиента", "widgets", true, false},
	{"renewal", "Скоро продление amoCRM", "accounts", false, false},
	{"seats", "Изменилось число пользователей amoCRM", "accounts", true, false},
	{"subscription", "Клиенту продлили amoCRM", "accounts", false, false},
	{"billing", "Бонусы, счета и оплаты", "operations", true, false},
	{"pro_expiry", "Окончание PRO", "accounts", false, true},
	{"quiet", "", "", false, false},
}

func notificationRule(topic string) (noticeRule, bool) {
	for _, rule := range noticeRules {
		if rule.topic == topic {
			return rule, true
		}
	}
	return noticeRule{}, false
}

func (p Partner) enabledNotice(r noticeRule) bool {
	if r.mandatory {
		return true
	}
	value, saved := p.Notifications[r.topic]
	if r.pro {
		return p.Pro && value
	}
	return !saved || value
}

// NotificationSettings masks inaccessible preferences without overwriting them.
func (p Partner) NotificationSettings() map[string]bool {
	settings := make(map[string]bool, len(noticeRules))
	for _, r := range noticeRules {
		settings[r.topic] = p.enabledNotice(r)
	}
	return settings
}
