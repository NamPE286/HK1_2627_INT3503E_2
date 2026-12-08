_order_seq = 100


def v1_create_order(body):
    global _order_seq
    _order_seq += 1

    return {
        "order_id": f"ord_v1_{_order_seq}",
        "account_id": body.get("account_id", ""),
        "version": "v1",
        "status": "created",
    }


def v2_create_order(body):
    global _order_seq
    _order_seq += 1

    return {
        "order_id": f"ord_v2_{_order_seq}",
        "account_id": body.get("account_id", ""),
        "version": "v2",
        "status": "confirmed",
        "items": body.get("items", []),
    }
