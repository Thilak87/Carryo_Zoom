from flask import request
from flask_socketio import emit, join_room, leave_room
from models import db, User, Message, Reaction, ChannelMember
from datetime import datetime

# In-memory map of user_id -> socket sid
connected_users = {}

def cleanup_chat_disconnect(socketio, sid):
    """Mark disconnected user offline when their last socket closes."""
    disconnected_user_id = None
    for uid, sids in list(connected_users.items()):
        if sid in sids:
            sids.remove(sid)
            if not sids:
                del connected_users[uid]
                disconnected_user_id = uid
            break

    if disconnected_user_id:
        user = User.query.get(disconnected_user_id)
        if user:
            user.status = 'offline'
            user.last_seen = datetime.utcnow()
            db.session.commit()
            socketio.emit('user_status_changed', {
                'user_id': user.id,
                'status': 'offline',
                'last_seen': user.last_seen.isoformat()
            })

def register_chat_sockets(socketio):
    
    @socketio.on('connect')
    def handle_connect():
        pass

    @socketio.on('user_online')
    def handle_user_online(data):
        user_id = data.get('user_id')
        if not user_id:
            return
            
        if user_id not in connected_users:
            connected_users[user_id] = set()
        connected_users[user_id].add(request.sid)
        
        user = User.query.get(user_id)
        if user:
            user.status = data.get('status', 'online')
            user.last_seen = datetime.utcnow()
            db.session.commit()
            
            socketio.emit('user_status_changed', {
                'user_id': user.id,
                'status': user.status,
                'custom_status': user.custom_status,
                'last_seen': user.last_seen.isoformat()
            })

    @socketio.on('join_channel')
    def handle_join_channel(data):
        channel_id = data.get('channel_id')
        if channel_id:
            room = f"channel_{channel_id}"
            join_room(room)

    @socketio.on('leave_channel')
    def handle_leave_channel(data):
        channel_id = data.get('channel_id')
        if channel_id:
            room = f"channel_{channel_id}"
            leave_room(room)

    @socketio.on('join_dm')
    def handle_join_dm(data):
        user1 = data.get('user1')
        user2 = data.get('user2')
        if user1 and user2:
            room = f"dm_{min(user1, user2)}_{max(user1, user2)}"
            join_room(room)

    @socketio.on('send_message')
    def handle_send_message(data):
        sender_id = data.get('sender_id')
        channel_id = data.get('channel_id')
        recipient_id = data.get('recipient_id')
        content = data.get('content', '').strip()
        message_type = data.get('message_type', 'text')
        file_url = data.get('file_url')
        file_name = data.get('file_name')
        file_size = data.get('file_size')
        reply_to_id = data.get('reply_to_id')

        if not content and not file_url:
            return

        msg = Message(
            sender_id=sender_id,
            channel_id=channel_id,
            recipient_id=recipient_id,
            content=content,
            message_type=message_type,
            file_url=file_url,
            file_name=file_name,
            file_size=file_size,
            reply_to_id=reply_to_id
        )
        db.session.add(msg)
        db.session.commit()

        msg_data = msg.to_dict()

        if channel_id:
            room = f"channel_{channel_id}"
            socketio.emit('new_message', msg_data, room=room)
        elif recipient_id:
            room = f"dm_{min(sender_id, recipient_id)}_{max(sender_id, recipient_id)}"
            socketio.emit('new_message', msg_data, room=room)
            
            # Also notify recipient globally if in another room
            socketio.emit('direct_message_notification', {
                'message': msg_data,
                'recipient_id': recipient_id
            })

    @socketio.on('message_reaction')
    def handle_reaction(data):
        message_id = data.get('message_id')
        user_id = data.get('user_id')
        emoji = data.get('emoji')

        if not (message_id and user_id and emoji):
            return

        # Check if reaction exists
        existing = Reaction.query.filter_by(message_id=message_id, user_id=user_id, emoji=emoji).first()
        if existing:
            db.session.delete(existing)
        else:
            new_r = Reaction(message_id=message_id, user_id=user_id, emoji=emoji)
            db.session.add(new_r)
            
        db.session.commit()

        msg = Message.query.get(message_id)
        if msg:
            room = f"channel_{msg.channel_id}" if msg.channel_id else f"dm_{min(msg.sender_id, msg.recipient_id)}_{max(msg.sender_id, msg.recipient_id)}"
            socketio.emit('reaction_updated', {
                'message_id': message_id,
                'reactions': msg.to_dict()['reactions']
            }, room=room)

    @socketio.on('typing')
    def handle_typing(data):
        channel_id = data.get('channel_id')
        recipient_id = data.get('recipient_id')
        sender_id = data.get('sender_id')
        user_name = data.get('user_name', 'Someone')

        payload = {'sender_id': sender_id, 'user_name': user_name}

        if channel_id:
            room = f"channel_{channel_id}"
            emit('user_typing', payload, room=room, include_self=False)
        elif recipient_id and sender_id:
            room = f"dm_{min(sender_id, recipient_id)}_{max(sender_id, recipient_id)}"
            emit('user_typing', payload, room=room, include_self=False)

    @socketio.on('stop_typing')
    def handle_stop_typing(data):
        channel_id = data.get('channel_id')
        recipient_id = data.get('recipient_id')
        sender_id = data.get('sender_id')

        payload = {'sender_id': sender_id}
        if channel_id:
            room = f"channel_{channel_id}"
            emit('user_stop_typing', payload, room=room, include_self=False)
        elif recipient_id and sender_id:
            room = f"dm_{min(sender_id, recipient_id)}_{max(sender_id, recipient_id)}"
            emit('user_stop_typing', payload, room=room, include_self=False)
