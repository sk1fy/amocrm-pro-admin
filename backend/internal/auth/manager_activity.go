package auth

import (
	"context"
	"errors"
	"fmt"
	"math"
	"net/http"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

type managerSessionMode string

const (
	managerBrowser    managerSessionMode = "browser"
	managerRemembered managerSessionMode = "remembered"
)

func (m managerSessionMode) idleTTL() time.Duration {
	return ActivityIdleTTL(m == managerRemembered)
}

// ActivityIdleTTL is shared by the manager and partner sign-in forms.
func ActivityIdleTTL(rememberDevice bool) time.Duration {
	if rememberDevice {
		return 30 * time.Hour
	}
	return 8 * time.Hour
}

func (s *Service) LoginManager(ctx context.Context, email, password, ip, userAgent string, rememberDevice bool) (string, Account, error) {
	if s.audience != Managers {
		return "", Account{}, ErrInvalidCredentials
	}
	mode := managerBrowser
	if rememberDevice {
		mode = managerRemembered
	}
	return s.login(ctx, email, password, ip, userAgent, &mode)
}

func (s *Service) SetManagerLoginCookie(w http.ResponseWriter, token string, rememberDevice bool) {
	maxAge := 0
	if rememberDevice {
		maxAge = int(managerRemembered.idleTTL() / time.Second)
	}
	http.SetCookie(w, s.cookie(token, maxAge))
}

func (s *Service) SetManagerActivityCookie(w http.ResponseWriter, token string, expiresAt time.Time) {
	maxAge := int(math.Ceil(time.Until(expiresAt).Seconds()))
	if maxAge > 0 {
		http.SetCookie(w, s.cookie(token, maxAge))
	}
}

// ManagerActivity returns the current cookie deadline for a remembered
// device. An empty result denotes a browser or legacy session.
func (s *Service) ManagerActivity(ctx context.Context, sessionID uuid.UUID) (time.Time, error) {
	if s.audience != Managers || sessionID == uuid.Nil {
		return time.Time{}, ErrUnauthenticated
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return time.Time{}, fmt.Errorf("start manager activity: %w", err)
	}
	defer func() { _ = tx.Rollback(ctx) }()

	// Use the same lock order as grant changes. Recheck the session after
	// obtaining the exclusive row lock so expiry and revocation win.
	employee, err := lockManagerEmployee(ctx, tx, sessionID)
	if err != nil {
		return time.Time{}, err
	}
	var mode *managerSessionMode
	var lastSeen, expiresAt time.Time
	err = tx.QueryRow(ctx, `
		SELECT manager_mode, last_seen_at, expires_at FROM sessions
		WHERE id=$1 AND employee_id=$2 FOR UPDATE`, sessionID, employee).Scan(&mode, &lastSeen, &expiresAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return time.Time{}, ErrUnauthenticated
	}
	if err != nil {
		return time.Time{}, fmt.Errorf("lock manager activity session: %w", err)
	}
	if _, _, err := s.ManagerSnapshotTx(ctx, tx, sessionID); err != nil {
		return time.Time{}, err
	}
	if mode == nil {
		return time.Time{}, nil
	}
	var now time.Time
	if err := tx.QueryRow(ctx, `SELECT clock_timestamp()`).Scan(&now); err != nil {
		return time.Time{}, fmt.Errorf("read manager activity time: %w", err)
	}
	if !now.Before(expiresAt) {
		return time.Time{}, ErrUnauthenticated
	}
	if now.Sub(lastSeen) >= time.Minute {
		expiresAt = now.Add(mode.idleTTL())
		if _, err := tx.Exec(ctx, `UPDATE sessions SET last_seen_at=$2, expires_at=$3 WHERE id=$1`, sessionID, now, expiresAt); err != nil {
			return time.Time{}, fmt.Errorf("renew manager session: %w", err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return time.Time{}, fmt.Errorf("commit manager activity: %w", err)
	}
	if *mode == managerRemembered {
		return expiresAt, nil
	}
	return time.Time{}, nil
}
