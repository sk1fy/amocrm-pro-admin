package partners

import (
	"context"
	"crypto/sha256"
	"errors"
	"fmt"
	"math"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/sk1fy/amocrm-pro-admin/internal/auth"
)

const CookieName = "partner_session"

func (s *Service) ClearCookie() *http.Cookie {
	return s.cookie("", -1)
}

func (s *Service) cookie(value string, maxAge int) *http.Cookie {
	if s.cookieSecure {
		return &http.Cookie{Name: CookieName, Value: value, Path: "/", Secure: true, HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: maxAge}
	}
	return &http.Cookie{ //nolint:gosec // G124: Secure is disabled only when APP_ENV=development
		Name: CookieName, Value: value, Path: "/", HttpOnly: true, SameSite: http.SameSiteStrictMode, MaxAge: maxAge,
	}
}

func (s *Service) Login(ctx context.Context, phone, password, ip string, rememberDevice *bool) (Partner, *http.Cookie, error) {
	phone = NormalizePhone(phone)
	if !s.limiter.Allow(ip, phone) {
		return Partner{}, nil, ErrRateLimited
	}
	if phone == "" || len(password) > 1024 {
		return Partner{}, nil, ErrUnauthenticated
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	// Throttle unknown numbers identically, across instances and IPs.
	loginID := sha256.Sum256([]byte(phone))
	var cookie *http.Cookie
	var p Partner
	err := pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended($1,1))`, phone); err != nil {
			return err
		}
		var blocked bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM partner_login_failures
            WHERE id=$1 AND attempts=5 AND expires_at>clock_timestamp())`, loginID[:]).Scan(&blocked); err != nil {
			return err
		}
		if blocked {
			return ErrRateLimited
		}
		var id uuid.UUID
		var hash string
		err := tx.QueryRow(ctx, `SELECT p.id,p.password_hash FROM partners p
            JOIN partner_phones f ON f.partner_id=p.id WHERE f.phone=$1 AND f.position=1 AND p.enabled`, phone).Scan(&id, &hash)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return err
		}
		if !auth.Verify(password, hash) {
			if _, err := tx.Exec(ctx, `DELETE FROM partner_login_failures WHERE expires_at<=clock_timestamp()`); err != nil {
				return err
			}
			_, err := tx.Exec(ctx, `INSERT INTO partner_login_failures(id,attempts,expires_at)
                VALUES($1,1,clock_timestamp()+interval '15 minutes')
                ON CONFLICT(id) DO UPDATE SET attempts=partner_login_failures.attempts+1,expires_at=excluded.expires_at`, loginID[:])
			return err
		}
		// Recheck credentials while locking the partner before opening a
		// session, so that a concurrent password change revokes it too.
		if _, err := tx.Exec(ctx, `SELECT id FROM partners WHERE id=$1 FOR UPDATE`, id); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `UPDATE partners SET last_login_at=clock_timestamp()
            WHERE id=$1 AND enabled AND password_hash=$2 AND EXISTS(
                SELECT 1 FROM partner_phones WHERE partner_id=$1 AND phone=$3 AND position=1)`, id, hash, phone)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrUnauthenticated
		}
		if _, err := tx.Exec(ctx, `DELETE FROM partner_login_failures WHERE id=$1`, loginID[:]); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM partner_sessions WHERE partner_id=$1 AND expires_at<=now()`, id); err != nil {
			return err
		}
		plain, digest, err := auth.NewToken()
		if err != nil {
			return err
		}
		ttl := s.absoluteTTL
		if rememberDevice != nil {
			ttl = auth.ActivityIdleTTL(*rememberDevice)
		}
		if _, err := tx.Exec(ctx, `INSERT INTO partner_sessions(partner_id,token_hash,expires_at,remember_device)
            VALUES($1,$2,clock_timestamp()+$3::interval,$4)`, id, digest, ttl, rememberDevice); err != nil {
			return err
		}
		p, err = s.scanPartner(tx.QueryRow(ctx, partnerSelect+"WHERE p.id=$1", id))
		maxAge := int(ttl / time.Second)
		if rememberDevice != nil && !*rememberDevice {
			maxAge = 0
		}
		cookie = s.cookie(plain, maxAge)
		return err
	})
	if err != nil {
		return Partner{}, nil, fmt.Errorf("partner login: %w", err)
	}
	if cookie == nil {
		return Partner{}, nil, ErrUnauthenticated
	}
	return p, cookie, nil
}

func (s *Service) Lookup(ctx context.Context, token string) (Partner, error) {
	digest, err := auth.HashToken(token)
	if err != nil {
		return Partner{}, ErrUnauthenticated
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	// Only pre-upgrade sessions count background requests as activity.
	p, err := s.scanPartner(s.pool.QueryRow(ctx, `WITH legacy AS (
        UPDATE partner_sessions SET updated_at=now() WHERE token_hash=$1 AND remember_device IS NULL
        AND expires_at>now() AND updated_at>now()-$2::interval RETURNING partner_id
    ), active AS (
        SELECT partner_id,false AS tracks FROM legacy
        UNION ALL
        SELECT partner_id,true FROM partner_sessions WHERE token_hash=$1
        AND remember_device IS NOT NULL AND expires_at>clock_timestamp()
    ) `+partnerColumns+`,active.tracks FROM partners p JOIN active ON active.partner_id=p.id WHERE p.enabled`, digest, s.idleTTL))
	if errors.Is(err, ErrNotFound) {
		return Partner{}, ErrUnauthenticated
	}
	return p, err
}

func (s *Service) Logout(ctx context.Context, token string) error {
	digest, err := auth.HashToken(token)
	if err != nil {
		return nil
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	if _, err := s.pool.Exec(ctx, `DELETE FROM partner_sessions WHERE token_hash=$1`, digest); err != nil {
		return fmt.Errorf("partner logout: %w", err)
	}
	return nil
}

// Activity refreshes the current session without issuing a new token.
func (s *Service) Activity(ctx context.Context, token string) (*http.Cookie, error) {
	digest, err := auth.HashToken(token)
	if err != nil {
		return nil, ErrUnauthenticated
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	var cookie *http.Cookie
	err = pgx.BeginFunc(ctx, s.pool, func(tx pgx.Tx) error {
		// Lock in the same order as password changes. Check the deadline
		// after waiting for both locks so an expired session stays expired.
		var owner uuid.UUID
		if err := tx.QueryRow(ctx, `SELECT p.id FROM partners p
            JOIN partner_sessions s ON s.partner_id=p.id
            WHERE s.token_hash=$1 AND p.enabled AND p.archived_at IS NULL FOR SHARE OF p`, digest).Scan(&owner); err != nil {
			return err
		}
		var remember bool
		var expires, now time.Time
		if err := tx.QueryRow(ctx, `SELECT remember_device,expires_at FROM partner_sessions
            WHERE partner_id=$1 AND token_hash=$2 AND remember_device IS NOT NULL FOR UPDATE`, owner, digest).Scan(&remember, &expires); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, "SELECT clock_timestamp()").Scan(&now); err != nil {
			return err
		}
		if !now.Before(expires) {
			return ErrUnauthenticated
		}
		deadline := now.Add(auth.ActivityIdleTTL(remember))
		if deadline.Sub(expires) >= time.Minute {
			if _, err := tx.Exec(ctx, `UPDATE partner_sessions SET expires_at=$2 WHERE token_hash=$1`, digest, deadline); err != nil {
				return err
			}
			expires = deadline
		}
		if remember {
			cookie = s.cookie(token, int(math.Ceil(expires.Sub(now).Seconds())))
		}
		return nil
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrUnauthenticated
	}
	if err != nil {
		return nil, fmt.Errorf("partner activity: %w", err)
	}
	return cookie, nil
}
