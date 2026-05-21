const express = require('express')
const path = require('path')
const {open} = require('sqlite')
const sqlite3 = require('sqlite3')
const bcrypt = require('bcrypt')
const jwt = require('jsonwebtoken')

const app = express()
app.use(express.json())

const dbPath = path.join(__dirname, 'twitterClone.db')
let db = null

const initializeDBAndServer = async () => {
  try {
    db = await open({filename: dbPath, driver: sqlite3.Database})
    app.listen(3000, () =>
      console.log('Server Running at http://localhost:3000/'),
    )
  } catch (e) {
    console.log(`DB Error: ${e.message}`)
    process.exit(1)
  }
}
initializeDBAndServer()

// --- Authentication Middleware ---
const authenticateToken = (request, response, next) => {
  let jwtToken
  const authHeader = request.headers['authorization']
  if (authHeader !== undefined) {
    jwtToken = authHeader.split(' ')[1]
  }
  if (jwtToken === undefined) {
    response.status(401)
    response.send('Invalid JWT Token') //
  } else {
    jwt.verify(jwtToken, 'MY_SECRET_TOKEN', async (error, payload) => {
      if (error) {
        response.status(401)
        response.send('Invalid JWT Token') //
      } else {
        request.username = payload.username
        request.userId = payload.userId
        next() //
      }
    })
  }
}

// API 1: Register
app.post('/register/', async (request, response) => {
  const {username, password, name, gender} = request.body
  const selectUserQuery = `SELECT * FROM user WHERE username = '${username}';`
  const dbUser = await db.get(selectUserQuery)

  if (dbUser !== undefined) {
    response.status(400)
    response.send('User already exists') //
  } else if (password.length < 6) {
    response.status(400)
    response.send('Password is too short') //
  } else {
    const hashedPassword = await bcrypt.hash(password, 10)
    const createUserQuery = `INSERT INTO user (name, username, password, gender) VALUES ('${name}', '${username}', '${hashedPassword}', '${gender}');`
    await db.run(createUserQuery)
    response.status(200)
    response.send('User created successfully') //
  }
})

// API 2: Login
app.post('/login/', async (request, response) => {
  const {username, password} = request.body
  const selectUserQuery = `SELECT * FROM user WHERE username = '${username}';`
  const dbUser = await db.get(selectUserQuery)

  if (dbUser === undefined) {
    response.status(400)
    response.send('Invalid user') //
  } else {
    const isPasswordMatched = await bcrypt.compare(password, dbUser.password)
    if (isPasswordMatched === true) {
      const payload = {username: username, userId: dbUser.user_id}
      const jwtToken = jwt.sign(payload, 'MY_SECRET_TOKEN')
      response.send({jwtToken}) //
    } else {
      response.status(400)
      response.send('Invalid password') //
    }
  }
})

// API 3: Feed
app.get('/user/tweets/feed/', authenticateToken, async (request, response) => {
  const getFeedQuery = `
    SELECT user.username, tweet.tweet, tweet.date_time AS dateTime
    FROM follower INNER JOIN tweet ON follower.following_user_id = tweet.user_id
    INNER JOIN user ON tweet.user_id = user.user_id
    WHERE follower.follower_user_id = ${request.userId}
    ORDER BY tweet.date_time DESC LIMIT 4;`
  const feed = await db.all(getFeedQuery)
  response.send(feed)
})

// API 4: Following
app.get('/user/following/', authenticateToken, async (request, response) => {
  const getFollowingQuery = `
    SELECT name FROM user INNER JOIN follower ON user.user_id = follower.following_user_id
    WHERE follower.follower_user_id = ${request.userId};`
  const following = await db.all(getFollowingQuery)
  response.send(following)
})

// API 5: Followers
app.get('/user/followers/', authenticateToken, async (request, response) => {
  const getFollowersQuery = `
    SELECT name FROM user INNER JOIN follower ON user.user_id = follower.follower_user_id
    WHERE follower.following_user_id = ${request.userId};`
  const followers = await db.all(getFollowersQuery)
  response.send(followers)
})

// --- Helper function for Tweet Access check (APIs 6, 7, 8) ---
const checkTweetAccess = async (request, response, next) => {
  const {tweetId} = request.params
  const tweetQuery = `
    SELECT * FROM tweet INNER JOIN follower ON tweet.user_id = follower.following_user_id
    WHERE tweet.tweet_id = ${tweetId} AND follower.follower_user_id = ${request.userId};`
  const tweet = await db.get(tweetQuery)
  if (tweet === undefined) {
    response.status(401)
    response.send('Invalid Request') //
  } else {
    next()
  }
}

// API 6: Tweet Details
app.get(
  '/tweets/:tweetId/',
  authenticateToken,
  checkTweetAccess,
  async (request, response) => {
    const {tweetId} = request.params
    const getTweetDetailsQuery = `
    SELECT tweet, (SELECT COUNT() FROM like WHERE tweet_id = ${tweetId}) AS likes,
    (SELECT COUNT() FROM reply WHERE tweet_id = ${tweetId}) AS replies, date_time AS dateTime
    FROM tweet WHERE tweet_id = ${tweetId};`
    const details = await db.get(getTweetDetailsQuery)
    response.send(details)
  },
)

// API 7: Tweet Likes
app.get(
  '/tweets/:tweetId/likes/',
  authenticateToken,
  checkTweetAccess,
  async (request, response) => {
    const {tweetId} = request.params
    const getLikesQuery = `
    SELECT user.username FROM user INNER JOIN like ON user.user_id = like.user_id
    WHERE like.tweet_id = ${tweetId};`
    const likes = await db.all(getLikesQuery)
    response.send({likes: likes.map(each => each.username)})
  },
)

// API 8: Tweet Replies
app.get(
  '/tweets/:tweetId/replies/',
  authenticateToken,
  checkTweetAccess,
  async (request, response) => {
    const {tweetId} = request.params
    const getRepliesQuery = `
    SELECT user.name, reply.reply FROM user INNER JOIN reply ON user.user_id = reply.user_id
    WHERE reply.tweet_id = ${tweetId};`
    const replies = await db.all(getRepliesQuery)
    response.send({replies})
  },
)

// API 9: My Tweets
app.get('/user/tweets/', authenticateToken, async (request, response) => {
  const getMyTweetsQuery = `
    SELECT tweet, (SELECT COUNT() FROM like WHERE tweet_id = tweet.tweet_id) AS likes,
    (SELECT COUNT() FROM reply WHERE tweet_id = tweet.tweet_id) AS replies, date_time AS dateTime
    FROM tweet WHERE user_id = ${request.userId};`
  const tweets = await db.all(getMyTweetsQuery)
  response.send(tweets)
})

// API 10: Create Tweet
app.post('/user/tweets/', authenticateToken, async (request, response) => {
  const {tweet} = request.body
  const postTweetQuery = `INSERT INTO tweet (tweet, user_id, date_time) VALUES ('${tweet}', ${
    request.userId
  }, '${new Date().toISOString().replace('T', ' ')}');`
  await db.run(postTweetQuery)
  response.send('Created a Tweet')
})

// API 11: Delete Tweet
app.delete(
  '/tweets/:tweetId/',
  authenticateToken,
  async (request, response) => {
    const {tweetId} = request.params
    const checkOwnershipQuery = `SELECT * FROM tweet WHERE tweet_id = ${tweetId} AND user_id = ${request.userId};`
    const tweet = await db.get(checkOwnershipQuery)
    if (tweet === undefined) {
      response.status(401)
      response.send('Invalid Request') //
    } else {
      await db.run(`DELETE FROM tweet WHERE tweet_id = ${tweetId};`)
      response.send('Tweet Removed') //
    }
  },
)

module.exports = app
