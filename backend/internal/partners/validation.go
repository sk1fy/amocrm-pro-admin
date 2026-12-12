package partners

import (
	"net/mail"
	"strings"
	"unicode/utf8"
)

// NormalizePhone uses the same digits for the login and installation lookup.
func NormalizePhone(raw string) string {
	raw = strings.TrimSpace(raw)
	if len(raw) > 64 {
		return ""
	}
	digits := strings.NewReplacer(" ", "", "-", "", "(", "", ")", "", "\u00a0", "").Replace(raw)
	if strings.HasPrefix(digits, "+") {
		if !strings.HasPrefix(digits, "+7") || len(digits) != 12 {
			return ""
		}
		digits = digits[1:]
	}
	if len(digits) == 10 {
		digits = "7" + digits
	}
	if len(digits) != 11 || (digits[0] != '7' && digits[0] != '8') || !decimal(digits) {
		return ""
	}
	return "7" + digits[1:]
}

func decimal(digits string) bool {
	for _, d := range digits {
		if d < '0' || d > '9' {
			return false
		}
	}
	return true
}

func validINN(inn string) bool {
	if !decimal(inn) || strings.Trim(inn, "0") == "" {
		return false
	}
	check := func(weights ...int) bool {
		sum := 0
		for i, w := range weights {
			sum += w * int(inn[i]-'0')
		}
		return sum%11%10 == int(inn[len(weights)]-'0')
	}
	switch len(inn) {
	case 10:
		return check(2, 4, 10, 3, 5, 9, 4, 6, 8)
	case 12:
		return check(7, 2, 4, 10, 3, 5, 9, 4, 6, 8) && check(3, 7, 2, 4, 10, 3, 5, 9, 4, 6, 8)
	}
	return false
}

func validEmail(email string) bool {
	addr, err := mail.ParseAddress(email)
	return len(email) <= 254 && err == nil && addr.Address == email
}

func (in Input) normalized(create bool) (Input, error) {
	in.Name = strings.TrimSpace(in.Name)
	in.Contact = strings.TrimSpace(in.Contact)
	in.Email = strings.TrimSpace(in.Email)
	in.INN = strings.TrimSpace(in.INN)
	for _, v := range []string{in.Name, in.Contact} {
		if v == "" || utf8.RuneCountInString(v) > 200 || strings.ContainsRune(v, 0) {
			return Input{}, ErrInvalid
		}
	}
	if !validEmail(in.Email) || !validINN(in.INN) || len(in.Phones) < 1 || len(in.Phones) > 4 {
		return Input{}, ErrInvalid
	}
	if create || in.Password != "" {
		if utf8.RuneCountInString(strings.TrimSpace(in.Password)) < 12 || utf8.RuneCountInString(in.Password) > 256 {
			return Input{}, ErrInvalid
		}
	}
	phones := make([]string, len(in.Phones))
	seen := make(map[string]bool)
	for i, raw := range in.Phones {
		phone := NormalizePhone(raw)
		if phone == "" || seen[phone] {
			return Input{}, ErrInvalid
		}
		seen[phone] = true
		phones[i] = phone
	}
	in.Phones = phones
	return in, nil
}
