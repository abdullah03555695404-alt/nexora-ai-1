import {Router} from 'express';
import {requireAuth,type AuthedRequest} from '../middleware/auth.ts';
import {facebookOAuthUrl,completeFacebookOAuth,refreshFacebookPageToken} from '../social/facebookOAuth.ts';
export const facebookOAuthRoutes=Router();
facebookOAuthRoutes.get('/social/facebook/oauth/start',requireAuth,(req:AuthedRequest,res)=>{
 try{res.redirect(302,facebookOAuthUrl(req.auth!.user!.id));}
 catch{res.status(503).json({error:'Facebook OAuth is not configured.'});}
});
facebookOAuthRoutes.get('/social/facebook/oauth/callback',async(req,res)=>{
 try{
  if(typeof req.query.code!=='string'||typeof req.query.state!=='string')throw new Error('FACEBOOK_OAUTH_CALLBACK_INVALID');
  const result=await completeFacebookOAuth(req.query.code,req.query.state);
  res.status(200).json({success:true,connected:true,expiresAt:result.expiresAt});
 }catch(error){res.status(400).json({success:false,error:error instanceof Error&&/^FACEBOOK_/.test(error.message)?error.message:'FACEBOOK_OAUTH_CALLBACK_FAILED'});}
});
facebookOAuthRoutes.post('/social/facebook/oauth/refresh',requireAuth,async(_req:AuthedRequest,res)=>{
 try{const result=await refreshFacebookPageToken(_req.auth!.user!.id);res.json({success:true,expiresAt:result.expiresAt});}
 catch(error){res.status(503).json({success:false,error:error instanceof Error&&/^FACEBOOK_/.test(error.message)?error.message:'FACEBOOK_TOKEN_REFRESH_FAILED'});}
});
