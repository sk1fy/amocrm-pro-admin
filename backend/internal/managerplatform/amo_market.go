package managerplatform

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"strconv"

	wire "github.com/sk1fy/amocrm-pro-admin/internal/platformwire"
)

func (c *Client) FetchAmoMarketSnapshot(ctx context.Context, after int64) (json.RawMessage, error) {
	response, err := c.wire.ReadAmoMarketSnapshots(ctx, &wire.ReadAmoMarketSnapshotsParams{After: strconv.FormatInt(after, 10)})
	if err != nil {
		return nil, ErrUnavailable
	}
	defer func() { _ = response.Body.Close() }()
	if response.StatusCode != http.StatusOK || !jsonMedia(response) {
		return nil, ErrUnavailable
	}
	body, err := io.ReadAll(response.Body)
	if err != nil {
		return nil, ErrUnavailable
	}
	var page struct {
		Items []json.RawMessage `json:"items"`
	}
	decoder := json.NewDecoder(bytes.NewReader(body))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&page) != nil || decoder.Decode(new(json.RawMessage)) != io.EOF || page.Items == nil || len(page.Items) > 1 {
		return nil, ErrUnavailable
	}
	if len(page.Items) == 0 {
		return nil, nil
	}
	return page.Items[0], nil
}
