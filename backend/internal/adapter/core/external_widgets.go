package core

import (
	"context"
	"strconv"
	"strings"
	"time"
	"unicode"

	"github.com/oapi-codegen/nullable"

	"github.com/sk1fy/amocrm-pro-admin/internal/adapter"
)

func (c *Client) ExternalWidgets(ctx context.Context, actor adapter.Actor, accountID *int64) ([]adapter.ExternalWidget, error) {
	path := "/admin/v1/external-widgets"
	if accountID != nil {
		path = "/admin/v1/accounts/" + strconv.FormatInt(*accountID, 10) + "/external-widgets"
	}
	var response struct {
		Items []struct {
			ProductCode    string                       `json:"product_code"`
			Enabled        *bool                        `json:"enabled"`
			Rejected       *int64                       `json:"rejected"`
			LastReceivedAt nullable.Nullable[time.Time] `json:"last_received_at"`
			WidgetVersion  nullable.Nullable[string]    `json:"widget_version"`
		} `json:"items"`
	}
	if err := c.get(ctx, actor, path, nil, &response); err != nil {
		return nil, err
	}
	invalid := adapter.Unavailable(c.desc.Code, "invalid external widget diagnostics")
	if response.Items == nil || len(response.Items) > 1 || (accountID == nil && len(response.Items) != 1) {
		return nil, invalid
	}
	rows := make([]adapter.ExternalWidget, 0, len(response.Items))
	for _, item := range response.Items {
		if item.ProductCode != "sona_a5x" || item.Enabled == nil || item.Rejected == nil || *item.Rejected < 0 ||
			!item.LastReceivedAt.IsSpecified() || !item.WidgetVersion.IsSpecified() {
			return nil, invalid
		}
		row := adapter.ExternalWidget{ProductCode: item.ProductCode, Enabled: *item.Enabled, Rejected: *item.Rejected}
		if t, err := item.LastReceivedAt.Get(); err == nil {
			if t.IsZero() {
				return nil, invalid
			}
			row.LastReceivedAt = new(t.UTC())
		}
		if v, err := item.WidgetVersion.Get(); err == nil {
			if strings.TrimSpace(v) == "" || len(v) > 64 || strings.ContainsFunc(v, unicode.IsControl) {
				return nil, invalid
			}
			row.WidgetVersion = &v
		}
		rows = append(rows, row)
	}
	return rows, nil
}
