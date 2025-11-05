var mongoose = require('mongoose');

var User = require('../models/user');

var Task = require('../models/task');





module.exports = function (router) {

    function fmt(msg, dat) { return { message: msg, data: dat }; }

    function parse_json(v, def) { if (v === undefined) return def; try { if (typeof v === 'object') return v; return JSON.parse(v); } catch (e) { return def; } }
    
    function parse_bool(v) { if (v === undefined) return false; if (typeof v === 'boolean') return v; var s = String(v).toLowerCase(); return s === 'true' || s === '1'; }

    function parse_num(v, def) { var n = parseInt(v, 10); return isNaN(n) ? def : n; }

    function grab_select(q) { return parse_json(q.select !== undefined ? q.select : q.filter, undefined); }

    async function sync_pending_for_user(u_id, u_name, new_set) {

        var cur_tasks = await Task.find({ assignedUser: u_id, completed: false }).select('_id').lean();
        var cur_set = new Set(cur_tasks.map(function (t) { return String(t._id); }));

        var nxt_set = new Set((new_set || []).map(function (x) { return String(x); }));

        var to_remove = []; var to_add = [];
        cur_set.forEach(function (x) { if (!nxt_set.has(x)) to_remove.push(x); });

        nxt_set.forEach(function (x) { if (!cur_set.has(x)) to_add.push(x); });

        if (to_remove.length) await Task.updateMany({ _id: { $in: to_remove } }, { $set: { assignedUser: '', assignedUserName: 'unassigned' } });
        if (to_add.length) await Task.updateMany({ _id: { $in: to_add } }, { $set: { assignedUser: u_id, assignedUserName: u_name } });
    }


    function DDem(a, b) { return a ? a : b; }

    router.route('/users')
        .get(async function (req, res) {
            try {
                var where_q = parse_json(req.query.where, {});

                var sort_q = parse_json(req.query.sort, undefined);
                var select_q = grab_select(req.query);
                var skip_n = parse_num(req.query.skip, 0);

                var limit_n = parse_num(req.query.limit, 0);
                var cnt = parse_bool(req.query.count);

                if (cnt) {
                    var c = await User.countDocuments(where_q);

                    return res.status(200).json(fmt('OK', c));
                }

                var q = User.find(where_q);
                if (sort_q) q = q.sort(sort_q);

                if (select_q) q = q.select(select_q);
                if (skip_n) q = q.skip(skip_n);

                if (limit_n) q = q.limit(limit_n);

                var users = await q.lean();


                var has_where = (req.query.where !== undefined) && String(req.query.where).trim() !== '';

                if (has_where && (!users || users.length === 0)) return res.status(404).json(fmt('No users match query', []));
                return res.status(200).json(fmt('OK', users));
                
            } catch (e) {
                return res.status(500).json(fmt('Server error', null));
            }
        })
        .post(async function (req, res) {
            try {
                var name = DDem(req.body.name, '').trim();
                var email = DDem(req.body.email, '').trim();

                if (!name || !email) return res.status(400).json(fmt('Name and email are required', null));
                var pend = Array.isArray(req.body.pendingTasks) ? req.body.pendingTasks : [];

                pend = Array.from(new Set(pend.map(function (x) { return String(x); })));

                var user = new User({ name: name, email: email, pendingTasks: pend });


                try {
                    await user.save();
                } catch (err) {
                    if (err && err.code === 11000) return res.status(400).json(fmt('Email already exists', null));
                    return res.status(500).json(fmt('Server error', null));
                }

                if (user.pendingTasks && user.pendingTasks.length) {
                    await sync_pending_for_user(String(user._id), user.name, user.pendingTasks);
                }

                var saved = await User.findById(user._id).lean();
                return res.status(201).json(fmt('User created', saved));

            } catch (e) {
                return res.status(500).json(fmt('Server error', null));
            }
        });



    router.route('/users/:id')
        .get(async function (req, res) {
            try {

                var select_q = grab_select(req.query);
                var q = User.findById(req.params.id);

                if (select_q) q = q.select(select_q);
                var u = await q.lean();

                
                if (!u) return res.status(404).json(fmt('User not found', null));
                return res.status(200).json(fmt('OK', u));
            } catch (e) {
                return res.status(500).json(fmt('Server error', null));
            }
        })
        .put(async function (req, res) {
            try {
                var u = await User.findById(req.params.id);

                if (!u) return res.status(404).json(fmt('User not found', null));
                var name = DDem(req.body.name, '').trim();

                var email = DDem(req.body.email, '').trim();
                if (!name || !email) return res.status(400).json(fmt('Name and email are required', null));

                var dup = await User.findOne({ email: email, _id: { $ne: u._id } }).lean();
                if (dup) return res.status(400).json(fmt('Email already exists', null));
                var pend = Array.isArray(req.body.pendingTasks) ? req.body.pendingTasks : [];


                pend = Array.from(new Set(pend.map(function (x) { return String(x); })));
                u.name = name;

                u.email = email;

                u.pendingTasks = pend;
                await u.save();
                await sync_pending_for_user(String(u._id), u.name, u.pendingTasks);
                var out = await User.findById(u._id).lean();

                return res.status(200).json(fmt('User updated', out));
            } catch (e) {
                return res.status(500).json(fmt('Server error', null));
            }
        })
        .delete(async function (req, res) {
            try {
                var u = await User.findById(req.params.id);

                if (!u) return res.status(404).json(fmt('User not found', null));

                await Task.updateMany({ assignedUser: String(u._id) }, { $set: { assignedUser: '', assignedUserName: 'unassigned' } });
                await u.deleteOne();
                return res.status(200).json(fmt('User deleted', null));
            } catch (e) {
                return res.status(500).json(fmt('Server error', null));
            }
        });

    return router;


}


