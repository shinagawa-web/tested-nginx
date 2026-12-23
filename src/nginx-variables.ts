const words = (text: string) => text.split(/\s+/)

export const NGINX_VARIABLES = new Set(
  words(`ancient_browser args binary_remote_addr body_bytes_sent bytes_sent connection connection_requests connection_time
    connections_active connections_reading connections_waiting connections_writing content_length content_type
    date_gmt date_local document_root document_uri fastcgi_path_info fastcgi_script_name gzip_ratio host hostname
    http2 http3 https invalid_referer is_args is_request_port limit_conn_status limit_rate limit_req_status
    modern_browser msec msie nginx_version pid pipe proxy_add_x_forwarded_for proxy_host proxy_port
    proxy_protocol_addr proxy_protocol_port proxy_protocol_server_addr proxy_protocol_server_port
    proxy_protocol_tlv_aws_vpce_id proxy_protocol_tlv_azure_pel_id proxy_protocol_tlv_gcp_conn_id query_string
    realip_remote_addr realip_remote_port realpath_root remote_addr remote_port remote_user request request_body
    request_body_file request_completion request_filename request_id request_length request_method request_port
    request_time request_uri scheme secure_link secure_link_expires server_addr server_name server_port
    server_protocol slice_range ssl_alpn_protocol ssl_cipher ssl_ciphers ssl_client_cert ssl_client_escaped_cert
    ssl_client_fingerprint ssl_client_i_dn ssl_client_i_dn_legacy ssl_client_raw_cert ssl_client_s_dn
    ssl_client_s_dn_legacy ssl_client_serial ssl_client_sigalg ssl_client_v_end ssl_client_v_remain
    ssl_client_v_start ssl_client_verify ssl_curve ssl_curves ssl_early_data ssl_ech_outer_server_name
    ssl_ech_status ssl_protocol ssl_server_name ssl_session_id ssl_session_reused ssl_sigalg status
    tcpinfo_rcv_space tcpinfo_rtt tcpinfo_rttvar tcpinfo_snd_cwnd time_iso8601 time_local uid_got uid_reset uid_set
    upstream_addr upstream_bytes_received upstream_bytes_sent upstream_cache_status upstream_connect_time
    upstream_header_time upstream_response_length upstream_response_time upstream_status uri`),
)

const ELSEWHERE = new Set(
  words(`brotli_ratio bytes_received protocol session_time ssl_preread_alpn_protocols ssl_preread_protocol
    ssl_preread_server_name ssl_sigalgs time_iso8601_ms upstream_first_byte_time upstream_last_addr
    upstream_last_server_name upstream_queue_time upstream_session_time`),
)

const OF_MODULE = /^(?:acme|geoip2?|jwt|mqtt_preread|oidc|otel|proxy_protocol_tlv|session_log)_/

export const isElsewhere = (name: string): boolean => ELSEWHERE.has(name) || OF_MODULE.test(name)

export const HEADER_VARIABLES = new Set(
  words(`http_accept_language http_authorization http_cookie http_host http_referer http_upgrade http_user_agent
    http_x_forwarded_for http_x_forwarded_proto`),
)
