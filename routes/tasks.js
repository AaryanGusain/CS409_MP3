var mongoose = require('mongoose');

var Task = require('../models/task');

var User = require('../models/user');


module.exports = function (router) {
    function fmt(msg, dat) { return { message: msg, data: dat }; }



    function parse_json(v, def) { if (v === undefined) return def; try { if (typeof v === 'object') return v; return JSON.parse(v); } catch (e) { return def; } }


    function parse_bool(v) { if (v === undefined) return false; if (typeof v === 'boolean') return v; var s = String(v).toLowerCase(); return s === 'true' || s === '1'; }
    function parse_num(v, def) { var n = parseInt(v, 10); return isNaN(n) ? def : n; }

    function grab_select(q) { return parse_json(q.select !== undefined ? q.select : q.filter, undefined); }


    function norm_deadline(v) { if (v instanceof Date) return v; if (typeof v === 'number') return new Date(v); var s = String(v); var n = parseInt(s, 10); if (!isNaN(n)) return new Date(n); return new Date(s); }
    async function sync_task_links(old_t, new_t) {

        var prev_u = old_t ? String(old_t.assignedUser || '') : '';

        var next_u = new_t ? String(new_t.assignedUser || '') : '';
        var is_done = !!new_t.completed;


        if (prev_u && prev_u !== next_u) {
            await User.updateOne({ _id: prev_u }, { $pull: { pendingTasks: String(new_t._id) } });
        }
        if (next_u) {

            var uu = await User.findById(next_u);
            if (!uu) throw new Error('bad-user');

            new_t.assignedUserName = uu.name;
            if (!is_done) await User.updateOne({ _id: next_u }, { $addToSet: { pendingTasks: String(new_t._id) } });
            if (is_done) await User.updateOne({ _id: next_u }, { $pull: { pendingTasks: String(new_t._id) } });
        } else {
            new_t.assignedUserName = 'unassigned';
        }
    }
    function ddlck_dem(x) { return x; }

    router.route('/tasks')
        .get(async function (req, res) {

            try {
                var where_q = parse_json(req.query.where, {});
                var sort_q = parse_json(req.query.sort, undefined);

                var select_q = grab_select(req.query);
                var skip_n = parse_num(req.query.skip, 0);

                var limit_n = parse_num(req.query.limit, 100);
                var cnt = parse_bool(req.query.count);
                if (cnt) {

                    var c = await Task.countDocuments(where_q);
                    return res.status(200).json(fmt('OK', c));
                }

                var q = Task.find(where_q);

                if (sort_q) q = q.sort(sort_q);
                if (select_q) q = q.select(select_q);

                if (skip_n) q = q.skip(skip_n);
                if (limit_n) q = q.limit(limit_n);
                var tasks = await q.lean();
                var has_where = (req.query.where !== undefined) && String(req.query.where).trim() !== '';


                if (has_where && (!tasks || tasks.length === 0)) return res.status(404).json(fmt('No tasks match query', []));

                return res.status(200).json(fmt('OK', tasks));
            } catch (e) {
                return res.status(500).json(fmt('Server error', null));

            }
        })
        .post(async function (req, res) {
            try {
                var name = (req.body.name || '').trim();
                var deadline = req.body.deadline;
                if (!name || !deadline) return res.status(400).json(fmt('Name and deadline are required', null));

                var descr = ddlck_dem(req.body.description || '');
                var completed = parse_bool(req.body.completed);

                var assignedUser = req.body.assignedUser ? String(req.body.assignedUser) : '';
                var t = new Task({ name: name, description: descr, deadline: norm_deadline(deadline), completed: completed, assignedUser: assignedUser });


                await sync_task_links(null, t);
                await t.save();
                var saved = await Task.findById(t._id).lean();

                return res.status(201).json(fmt('Task created', saved));

            } catch (e) {
                if (e && e.message === 'bad-user') return res.status(400).json(fmt('Assigned user does not exist', null));
                return res.status(500).json(fmt('Server error', null));



            }
        });

    router.route('/tasks/:id')
        .get(async function (req, res) {
            try {
                var select_q = grab_select(req.query);
                var q = Task.findById(req.params.id);



                if (select_q) q = q.select(select_q);
                var t = await q.lean();

                if (!t) return res.status(404).json(fmt('Task not found', null));

                return res.status(200).json(fmt('OK', t));
            } catch (e) {



                return res.status(500).json(fmt('Server error', null));
            }
        })
        .put(async function (req, res) {
            try {
                var t = await Task.findById(req.params.id);
                if (!t) return res.status(404).json(fmt('Task not found', null));
                var name = (req.body.name || '').trim();


                var deadline = req.body.deadline;
                if (!name || !deadline) return res.status(400).json(fmt('Name and deadline are required', null));
                var descr = req.body.description || '';

                var completed = parse_bool(req.body.completed);
                var assignedUser = req.body.assignedUser ? String(req.body.assignedUser) : '';

                var prev = t.toObject();

                t.name = name;
                t.description = descr;
                t.deadline = norm_deadline(deadline);

                t.completed = completed;
                t.assignedUser = assignedUser;
                await sync_task_links(prev, t);
                await t.save();

                var out = await Task.findById(t._id).lean();
                return res.status(200).json(fmt('Task updated', out));
            } catch (e) {
                if (e && e.message === 'bad-user') return res.status(400).json(fmt('Assigned user does not exist', null));

                return res.status(500).json(fmt('Server error', null));
            }
        })
        .delete(async function (req, res) {
            try {
                var t = await Task.findById(req.params.id);
                if (!t) return res.status(404).json(fmt('Task not found', null));

                if (t.assignedUser) {
                    await User.updateOne({ _id: String(t.assignedUser) }, { $pull: { pendingTasks: String(t._id) } });
                    
                }
                await t.deleteOne();
                return res.status(200).json(fmt('Task deleted', null));
            } catch (e) {
                return res.status(500).json(fmt('Server error', null));


            }
        });

    return router;
}


