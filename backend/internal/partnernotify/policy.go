package partnernotify

import (
	"errors"
	"strings"

	"github.com/google/uuid"
)

const TestBot = "rkrs_partners_testik_bot"

type Policy struct {
	Base     string
	Partners map[uuid.UUID]bool
	Topics   map[string]bool
}

func Configuration(mode, bot, origin, routes, audience, topics string) (Policy, error) {
	bad := errors.New("invalid Telegram environment or audience")
	var p Policy
	switch mode {
	case "", "test":
		if bot != TestBot || routes == "" || audience != "" || origin == "https://part.rkrs.ru" {
			return p, bad
		}
		p.Base = "https://test-admin.rkrs.ru/part/"
		if topics == "" {
			return p, nil
		}
	case "production":
		if strings.EqualFold(bot, TestBot) || routes != "" || origin != "https://part.rkrs.ru" || audience == "" || topics == "" {
			return p, bad
		}
		p.Base = origin + "/"
		if audience != "all" {
			p.Partners = map[uuid.UUID]bool{}
			for raw := range strings.SplitSeq(audience, ",") {
				id, err := uuid.Parse(raw)
				if err != nil || id == uuid.Nil || id.String() != raw || p.Partners[id] {
					return Policy{}, bad
				}
				p.Partners[id] = true
			}
		}
	default:
		return p, bad
	}
	p.Topics = map[string]bool{}
	if topics == "none" {
		return p, nil
	}
	for topic := range strings.SplitSeq(topics, ",") {
		switch topic {
		case "phone", "referral", "expiring", "removed", "renewal", "discovery", "subscription", "seats", "billing", "pro_expiry", "limit":
			if p.Topics[topic] {
				return Policy{}, bad
			}
			p.Topics[topic] = true
		default:
			return Policy{}, bad
		}
	}
	return p, nil
}

func (p Policy) permits(id uuid.UUID, topic string) bool {
	return (p.Partners == nil || p.Partners[id]) && (p.Topics == nil || p.Topics[topic])
}
