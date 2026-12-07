package auth

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/netip"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

const (
	StatusActive   = "active"
	StatusDisabled = "disabled"

	ReasonLogout     = "logout"
	ReasonAdmin      = "admin"
	ReasonRoleChange = "role_change"
	ReasonDisabled   = "disabled"
	ReasonExpired    = "expired"

	sessionRetention = 30 * 24 * time.Hour
)

var (
	ErrInvalidCredentials = errors.New("invalid credentials")
	ErrUnauthenticated    = errors.New("unauthenticated")
	ErrNotFound           = errors.New("not found")
)

type Service struct {
	pool         *pgxpool.Pool
	timeout      time.Duration
	absoluteTTL  time.Duration
	idleTTL      time.Duration
	cookieSecure bool
	audience     Audience
}

type Account struct {
	ID                   uuid.UUID
	Email                string
	Name                 string
	Role                 string
	Status               string
	TechnicalAccess      bool
	ManagerGrants        []ManagerGrant
	ManagerGrantsVersion int64
}

type Session struct {
	ID           uuid.UUID
	EmployeeID   uuid.UUID
	CreatedAt    time.Time
	LastSeenAt   time.Time
	ExpiresAt    time.Time
	RevokedAt    *time.Time
	RevokeReason *string
	IP           *string
	UserAgent    *string
}

type Principal struct {
	TracksActivity bool
	Audience       Audience
	SessionID      uuid.UUID
	EmployeeID     uuid.UUID
	Account        Account
}

func NewService(pool *pgxpool.Pool, timeout, absoluteTTL, idleTTL time.Duration, cookieSecure bool) *Service {
	return &Service{
		pool:         pool,
		timeout:      timeout,
		absoluteTTL:  absoluteTTL,
		idleTTL:      idleTTL,
		cookieSecure: cookieSecure,
		audience:     CoreAdmin,
	}
}

func (s *Service) Login(ctx context.Context, email, password, ip, userAgent string) (string, Account, error) {
	return s.login(ctx, email, password, ip, userAgent, nil)
}

func (s *Service) login(ctx context.Context, email, password, ip, userAgent string, mode *managerSessionMode) (string, Account, error) {
	email = NormalizeEmail(email)
	if utf8.RuneCountInString(email) > MaxEmailLength {
		_ = Verify(password, dummyPasswordHash())
		return "", Account{}, ErrInvalidCredentials
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()

	account, passwordHash, err := s.lookupByEmail(ctx, email)
	if err != nil {
		if errors.Is(err, ErrNotFound) {
			_ = Verify(password, dummyPasswordHash())
			return "", Account{}, ErrInvalidCredentials
		}
		return "", Account{}, err
	}
	if passwordHash == nil || *passwordHash == "" {
		_ = Verify(password, dummyPasswordHash())
		return "", Account{}, ErrInvalidCredentials
	}
	if !Verify(password, *passwordHash) || account.Status != StatusActive || (s.audience == CoreAdmin && !account.TechnicalAccess) {
		return "", Account{}, ErrInvalidCredentials
	}

	if s.audience == Managers {
		account.ManagerGrants, account.ManagerGrantsVersion, err = s.managerGrants(ctx, account.ID)
		if err != nil {
			return "", Account{}, err
		}
		if len(account.ManagerGrants) == 0 {
			return "", Account{}, ErrInvalidCredentials
		}
	}

	plain, tokenHash, err := NewToken()
	if err != nil {
		return "", Account{}, err
	}
	ttl := s.absoluteTTL
	if mode != nil {
		ttl = mode.idleTTL()
	}
	expiresAt := time.Now().UTC().Add(ttl)
	statement := `
		INSERT INTO sessions (employee_id, token_hash, expires_at, ip, user_agent, audience)
		VALUES ($1, $2, $3, $4, $5, $6)`
	args := []any{account.ID, tokenHash, expiresAt, inetArg(ip), truncateUA(userAgent), s.audience}
	if s.audience == Managers {
		statement = `
			INSERT INTO sessions (employee_id, token_hash, expires_at, ip, user_agent, audience, manager_mode)
			SELECT e.id, $2, $3, $4, $5, $6, $8 FROM employees e
			WHERE e.id=$1 AND e.manager_grants_version=$7 AND e.status='active'
			FOR SHARE`
		args = append(args, account.ManagerGrantsVersion, mode)
	}
	inserted, err := s.pool.Exec(ctx, statement, args...)
	if err != nil {
		return "", Account{}, fmt.Errorf("create session: %w", err)
	}
	if inserted.RowsAffected() == 0 {
		return "", Account{}, ErrInvalidCredentials
	}
	return plain, account, nil
}

func (s *Service) Lookup(ctx context.Context, token string) (Principal, error) {
	hash, err := HashToken(token)
	if err != nil {
		return Principal{}, ErrUnauthenticated
	}
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()

	if s.audience == Managers {
		return s.lookupManager(ctx, hash, nil, true)
	}

	var principal Principal
	var lastSeen, expiresAt time.Time
	var revokedAt *time.Time
	var status string
	err = s.pool.QueryRow(ctx, `
		SELECT s.id, s.employee_id, s.last_seen_at, s.expires_at, s.revoked_at,
		       e.email, e.name, e.role, e.status
		FROM sessions s
		JOIN employees e ON e.id = s.employee_id
		WHERE s.token_hash = $1 AND s.audience = $2 AND e.technical_access`, hash, s.audience).Scan(
		&principal.SessionID, &principal.EmployeeID, &lastSeen, &expiresAt, &revokedAt,
		&principal.Account.Email, &principal.Account.Name, &principal.Account.Role, &status,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Principal{}, ErrUnauthenticated
		}
		return Principal{}, fmt.Errorf("lookup session: %w", err)
	}
	principal.Audience = s.audience
	principal.Account.ID = principal.EmployeeID
	principal.Account.Status = status
	now := time.Now().UTC()
	if revokedAt != nil || now.After(expiresAt) || now.After(lastSeen.Add(s.idleTTL)) || status != StatusActive {
		if revokedAt == nil {
			_, _ = s.pool.Exec(ctx, `
				UPDATE sessions
				SET revoked_at = now(), revoke_reason = $2
				WHERE id = $1 AND revoked_at IS NULL`, principal.SessionID, ReasonExpired)
		}
		return Principal{}, ErrUnauthenticated
	}
	if now.Sub(lastSeen) >= time.Minute {
		_, _ = s.pool.Exec(ctx, `
			UPDATE sessions SET last_seen_at = now()
			WHERE id = $1 AND last_seen_at <= now() - interval '1 minute'`, principal.SessionID)
	}
	return principal, nil
}

func (s *Service) Revoke(ctx context.Context, sessionID uuid.UUID, reason string) error {
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	tag, err := s.pool.Exec(ctx, `
		UPDATE sessions
		SET revoked_at = now(), revoke_reason = $2
		WHERE id = $1 AND audience = $3 AND revoked_at IS NULL`, sessionID, reason, s.audience)
	if err != nil {
		return fmt.Errorf("revoke session: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Service) RevokeOwned(ctx context.Context, sessionID, employeeID uuid.UUID, reason string) error {
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	return s.RevokeOwnedTx(ctx, s.pool, sessionID, employeeID, reason)
}

func (s *Service) RevokeOwnedTx(ctx context.Context, db sessionExecutor, sessionID, employeeID uuid.UUID, reason string) error {
	tag, err := db.Exec(ctx, `
		UPDATE sessions
		SET revoked_at = now(), revoke_reason = $3
		WHERE id = $1 AND employee_id = $2 AND audience = $4 AND revoked_at IS NULL`, sessionID, employeeID, reason, s.audience)
	if err != nil {
		return fmt.Errorf("revoke owned session: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Service) RevokeAll(ctx context.Context, employeeID uuid.UUID, reason string) error {
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	return s.RevokeAllTx(ctx, s.pool, employeeID, reason)
}

type sessionExecutor interface {
	Exec(context.Context, string, ...any) (pgconn.CommandTag, error)
}

func (s *Service) RevokeAllTx(ctx context.Context, db sessionExecutor, employeeID uuid.UUID, reason string) error {
	var audience *Audience
	if reason == ReasonRoleChange {
		core := CoreAdmin
		audience = &core
	}
	if _, err := db.Exec(ctx, `
		UPDATE sessions
		SET revoked_at = now(), revoke_reason = $2
		WHERE employee_id = $1 AND revoked_at IS NULL
		  AND ($3::text IS NULL OR audience = $3)`, employeeID, reason, audience); err != nil {
		return fmt.Errorf("revoke employee sessions: %w", err)
	}
	return nil
}

func (s *Service) ListOwn(ctx context.Context, employeeID uuid.UUID) ([]Session, error) {
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	rows, err := s.pool.Query(ctx, `
		SELECT id, employee_id, created_at, last_seen_at, expires_at, revoked_at, revoke_reason,
		       host(ip)::text, user_agent
		FROM sessions
		WHERE employee_id = $1 AND audience = $2
		ORDER BY created_at DESC, id DESC`, employeeID, s.audience)
	if err != nil {
		return nil, fmt.Errorf("list sessions: %w", err)
	}
	defer rows.Close()
	items := make([]Session, 0)
	for rows.Next() {
		var item Session
		if err := rows.Scan(
			&item.ID, &item.EmployeeID, &item.CreatedAt, &item.LastSeenAt, &item.ExpiresAt,
			&item.RevokedAt, &item.RevokeReason, &item.IP, &item.UserAgent,
		); err != nil {
			return nil, fmt.Errorf("scan session: %w", err)
		}
		items = append(items, item)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate sessions: %w", err)
	}
	return items, nil
}

// PruneExpiredBefore deletes sessions that were revoked or expired before the
// cutoff and returns the number of deleted rows. Active sessions are never
// deleted: the expiry branch additionally requires expires_at < now(), so even
// a future cutoff cannot remove a live session.
func (s *Service) PruneExpiredBefore(ctx context.Context, before time.Time) (int64, error) {
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	tag, err := s.pool.Exec(ctx, `
		DELETE FROM sessions
		WHERE (revoked_at IS NOT NULL AND revoked_at < $1)
		   OR (revoked_at IS NULL AND expires_at < $1 AND expires_at < now())`,
		before.UTC())
	if err != nil {
		return 0, fmt.Errorf("prune sessions: %w", err)
	}
	return tag.RowsAffected(), nil
}

// CountExpiredBefore reports how many sessions PruneExpiredBefore would delete
// without touching them (dry run).
func (s *Service) CountExpiredBefore(ctx context.Context, before time.Time) (int64, error) {
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	var count int64
	if err := s.pool.QueryRow(ctx, `
		SELECT count(*) FROM sessions
		WHERE (revoked_at IS NOT NULL AND revoked_at < $1)
		   OR (revoked_at IS NULL AND expires_at < $1 AND expires_at < now())`,
		before.UTC()).Scan(&count); err != nil {
		return 0, fmt.Errorf("count sessions for prune: %w", err)
	}
	return count, nil
}

func (s *Service) Cleanup(ctx context.Context) error {
	ctx, cancel := context.WithTimeout(ctx, s.timeout)
	defer cancel()
	if _, err := s.pool.Exec(ctx, `
		UPDATE sessions
		SET revoked_at = now(), revoke_reason = $1
		WHERE revoked_at IS NULL
		  AND (expires_at < now() OR
		       (manager_mode IS NULL AND last_seen_at < now() - ($2 * interval '1 millisecond')))`,
		ReasonExpired, s.idleTTL.Milliseconds(),
	); err != nil {
		return fmt.Errorf("expire sessions: %w", err)
	}
	if _, err := s.PruneExpiredBefore(ctx, time.Now().UTC().Add(-sessionRetention)); err != nil {
		return err
	}
	return nil
}

func (s *Service) SetCookie(w http.ResponseWriter, token string) {
	http.SetCookie(w, s.cookie(token, int(s.absoluteTTL/time.Second)))
}

func (s *Service) ClearCookie(w http.ResponseWriter) {
	http.SetCookie(w, s.cookie("", -1))
}

func (s *Service) cookie(value string, maxAge int) *http.Cookie {
	if s.cookieSecure {
		return &http.Cookie{
			Name:     s.cookieName(),
			Value:    value,
			Path:     "/",
			MaxAge:   maxAge,
			HttpOnly: true,
			Secure:   true,
			SameSite: http.SameSiteStrictMode,
		}
	}
	return developmentCookie(s.cookieName(), value, maxAge)
}

func developmentCookie(name, value string, maxAge int) *http.Cookie {
	return &http.Cookie{ //nolint:gosec // G124: Secure is disabled only when APP_ENV=development
		Name:     name,
		Value:    value,
		Path:     "/",
		MaxAge:   maxAge,
		HttpOnly: true,
		Secure:   false,
		SameSite: http.SameSiteStrictMode,
	}
}

func (s *Service) lookupByEmail(ctx context.Context, email string) (Account, *string, error) {
	var account Account
	var hash *string
	err := s.pool.QueryRow(ctx, `
		SELECT id, email, name, role, status, password_hash, technical_access
		FROM employees
		WHERE email = $1`, email).Scan(
		&account.ID, &account.Email, &account.Name, &account.Role, &account.Status, &hash, &account.TechnicalAccess,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return Account{}, nil, ErrNotFound
		}
		return Account{}, nil, fmt.Errorf("lookup employee: %w", err)
	}
	return account, hash, nil
}

// MaxEmailLength is the longest accepted address (RFC 5321 path limit).
const MaxEmailLength = 254

func NormalizeEmail(email string) string {
	return strings.ToLower(strings.TrimSpace(email))
}

// TruncateEmail bounds an untrusted address before it becomes a rate-limit
// key or an audit value.
func TruncateEmail(email string) string {
	if utf8.RuneCountInString(email) <= MaxEmailLength {
		return email
	}
	return string([]rune(email)[:MaxEmailLength])
}

func ClientIP(r *http.Request) string {
	return ClientIPFrom(r, false)
}

// ClientIPFrom returns the client address. With trustProxy it reads the
// rightmost X-Forwarded-For entry: the one trusted proxy in front of the API
// appends (or writes) the address it saw, while entries to its left come from
// the client and are ignored (ADR-0022). An unparsable rightmost entry is not
// replaced by an entry further left; X-Real-IP is used only without
// X-Forwarded-For.
func ClientIPFrom(r *http.Request, trustProxy bool) string {
	if trustProxy {
		if entry, ok := lastForwardedEntry(r.Header.Values("X-Forwarded-For")); ok {
			if ip := parseClientIP(entry); ip != "" {
				return ip
			}
			return peerIP(r.RemoteAddr)
		}
		if ip := firstHeaderIP(r.Header.Values("X-Real-IP")); ip != "" {
			return ip
		}
	}
	return peerIP(r.RemoteAddr)
}

// lastForwardedEntry returns the last comma-separated entry of the last
// non-blank X-Forwarded-For header line.
func lastForwardedEntry(values []string) (string, bool) {
	for i := len(values) - 1; i >= 0; i-- {
		if strings.TrimSpace(values[i]) == "" {
			continue
		}
		entries := strings.Split(values[i], ",")
		return entries[len(entries)-1], true
	}
	return "", false
}

func firstHeaderIP(values []string) string {
	for _, value := range values {
		if ip := parseClientIP(value); ip != "" {
			return ip
		}
	}
	return ""
}

func parseClientIP(value string) string {
	value = strings.TrimSpace(value)
	if value == "" {
		return ""
	}
	if addr, err := netip.ParseAddr(value); err == nil {
		return addr.String()
	}
	host, _, err := net.SplitHostPort(value)
	if err != nil {
		return ""
	}
	addr, err := netip.ParseAddr(host)
	if err != nil {
		return ""
	}
	return addr.String()
}

func peerIP(remoteAddr string) string {
	host, _, err := net.SplitHostPort(remoteAddr)
	if err != nil {
		host = remoteAddr
	}
	if _, err := netip.ParseAddr(host); err != nil {
		return ""
	}
	return host
}

func inetArg(ip string) any {
	if ip == "" {
		return nil
	}
	addr, err := netip.ParseAddr(ip)
	if err != nil {
		return nil
	}
	return addr
}

func truncateUA(value string) any {
	value = strings.TrimSpace(value)
	if value == "" {
		return nil
	}
	if len(value) > 512 {
		value = value[:512]
	}
	return value
}

func (s *Service) ManagerRevokeAudienceTx(ctx context.Context, tx pgx.Tx, employeeID uuid.UUID) error {
	_, err := tx.Exec(ctx, `UPDATE sessions SET revoked_at = now(), revoke_reason = $2
        WHERE employee_id = $1 AND audience = 'managers' AND revoked_at IS NULL`, employeeID, ReasonAdmin)
	if err != nil {
		return fmt.Errorf("revoke manager sessions: %w", err)
	}
	return nil
}
